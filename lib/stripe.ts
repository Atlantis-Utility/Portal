import "server-only";
import Stripe from "stripe";
import { createServiceRoleClient } from "./supabase/server";
import { withCache, invalidate } from "./server-cache";

/**
 * Billing through Stripe. Each client account is a Stripe customer
 * (accounts.stripe_customer_id); Atlantis staff invoice them from the
 * Billing page and Stripe emails the invoice with its pay link and PDF.
 * Clients see and pay their own invoices on the same page, and manage cards
 * and bank accounts in Stripe's customer portal.
 *
 * Invoices live in Stripe and are read from it (cached briefly, cleared by
 * the webhook and by every write here), so nothing can drift.
 */

export class BillingError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

export const stripeConfigured = () => Boolean(process.env.STRIPE_SECRET_KEY);

let client: Stripe | null = null;
export function stripe(): Stripe {
  if (!process.env.STRIPE_SECRET_KEY) throw new BillingError("Billing isn't set up yet (no Stripe key).", 503);
  client ??= new Stripe(process.env.STRIPE_SECRET_KEY, { appInfo: { name: "Atlantis Portal" } });
  return client;
}

/** Test mode (sk_test_…), so the page can say nothing real is charged. */
export const stripeTestMode = () => /^(sk|rk)_test_/.test(process.env.STRIPE_SECRET_KEY ?? "");

/**
 * The Stripe account also bills clients from before the portal. The portal
 * only ever changes what it made itself (tagged `portal_account_id`):
 * anything else in Stripe is read at most, never updated, sent or voided.
 */
export const portalMade = (o: { metadata?: Stripe.Metadata | null } | null | undefined) => Boolean(o?.metadata?.portal_account_id);
const notOurs = () => new BillingError("That was set up in Stripe outside the portal, so the portal leaves it alone. Change it in Stripe.", 409);

const db = () => createServiceRoleClient();

function friendly(err: unknown): never {
  if (err instanceof BillingError) throw err;
  const e = err as { type?: string; message?: string; statusCode?: number };
  if (e?.type === "StripeAuthenticationError") throw new BillingError("Stripe didn't accept the API key.", 502);
  if (e?.type?.startsWith("Stripe")) throw new BillingError(e.message ?? "Stripe refused that.", e.statusCode && e.statusCode < 500 ? 400 : 502);
  throw err;
}

// ── Clients ──────────────────────────────────────────────────────────────

export interface BillingAccount {
  id: string;
  name: string;
  isHome: boolean;
  stripeCustomerId: string | null;
  billingEmail: string;
}

export async function billingAccounts(): Promise<BillingAccount[]> {
  const { data, error } = await db().from("accounts").select("id, name, is_home, stripe_customer_id, billing_email").order("name");
  if (error) {
    if (/stripe_customer_id|billing_email/.test(error.message)) throw new BillingError("Billing needs supabase/migration-billing.sql run first.", 503);
    throw new BillingError(error.message, 500);
  }
  return (data ?? []).map((r) => ({
    id: String(r.id),
    name: String(r.name),
    isHome: Boolean(r.is_home),
    stripeCustomerId: (r.stripe_customer_id as string) || null,
    billingEmail: String(r.billing_email ?? ""),
  }));
}

export async function billingAccount(accountId: string): Promise<BillingAccount> {
  const a = (await billingAccounts()).find((x) => x.id === accountId);
  if (!a) throw new BillingError("No such client.", 404);
  return a;
}

/** Who the account's administrators are, to suggest a billing email. */
export async function suggestedEmail(accountId: string): Promise<string> {
  const { data } = await db().from("employees").select("email, data").eq("account_id", accountId);
  const admin = (data ?? []).find((e) => (e.data as { accessRole?: string } | null)?.accessRole === "Administrator" && e.email);
  return String(admin?.email ?? (data ?? []).find((e) => e.email)?.email ?? "");
}

/** The client's Stripe customer, made the first time it's billed. */
export async function ensureCustomer(accountId: string, email?: string): Promise<string> {
  const a = await billingAccount(accountId);
  const billingEmail = (email ?? a.billingEmail ?? "").trim().toLowerCase();
  try {
    if (a.stripeCustomerId) {
      if (billingEmail && billingEmail !== a.billingEmail) {
        const c = await stripe().customers.retrieve(a.stripeCustomerId);
        if (!("deleted" in c && c.deleted) && !portalMade(c as Stripe.Customer)) throw notOurs();
        await stripe().customers.update(a.stripeCustomerId, { email: billingEmail });
        await db().from("accounts").update({ billing_email: billingEmail }).eq("id", accountId);
      }
      return a.stripeCustomerId;
    }
    if (!billingEmail) throw new BillingError("Add the client's billing email; that's where Stripe sends the invoice.");
    // Someone already billed in Stripe directly would end up with two customers and two bills.
    const same = await stripe().customers.list({ email: billingEmail, limit: 10 });
    const theirs = same.data.find((c) => !portalMade(c));
    if (theirs) throw new BillingError(`${billingEmail} is already a customer in Stripe (${theirs.id}), billed outside the portal. Nothing was changed; leave them in Stripe for now.`, 409);
    const c = await stripe().customers.create(
      { name: a.name, email: billingEmail, metadata: { portal_account_id: accountId } },
      { idempotencyKey: `portal-customer-${accountId}` },
    );
    const { error } = await db().from("accounts").update({ stripe_customer_id: c.id, billing_email: billingEmail }).eq("id", accountId).is("stripe_customer_id", null);
    if (error) throw new BillingError(error.message, 500);
    return c.id;
  } catch (err) {
    friendly(err);
  }
}

// ── Invoices ─────────────────────────────────────────────────────────────

export interface InvoiceLine { description: string; quantity: number; unitAmount: number; amount: number }

export interface InvoiceView {
  id: string;
  number: string;
  accountId: string;
  accountName: string;
  customerEmail: string;
  /** draft, open, paid, void, uncollectible; plus "overdue" for an open one past its due date. */
  status: string;
  currency: string;
  /** Cents. */
  total: number;
  amountDue: number;
  amountPaid: number;
  amountRemaining: number;
  createdAt: number;
  dueAt: number | null;
  paidAt: number | null;
  sentAt: number | null;
  memo: string;
  footer: string;
  lines: InvoiceLine[];
  hostedUrl: string | null;
  pdfUrl: string | null;
}

function toView(inv: Stripe.Invoice, names: Map<string, string>, byCustomer: Map<string, string>): InvoiceView {
  const customerId = typeof inv.customer === "string" ? inv.customer : inv.customer?.id ?? "";
  const accountId = String(inv.metadata?.portal_account_id || byCustomer.get(customerId) || "");
  const dueAt = inv.due_date ? inv.due_date * 1000 : null;
  const overdue = inv.status === "open" && dueAt !== null && dueAt < Date.now();
  return {
    id: inv.id ?? "",
    number: inv.number ?? "Draft",
    accountId,
    accountName: names.get(accountId) ?? inv.customer_name ?? "Unknown client",
    customerEmail: inv.customer_email ?? "",
    status: overdue ? "overdue" : String(inv.status ?? "draft"),
    currency: inv.currency ?? "usd",
    total: inv.total ?? 0,
    amountDue: inv.amount_due ?? 0,
    amountPaid: inv.amount_paid ?? 0,
    amountRemaining: inv.amount_remaining ?? 0,
    createdAt: (inv.created ?? 0) * 1000,
    dueAt,
    paidAt: inv.status_transitions?.paid_at ? inv.status_transitions.paid_at * 1000 : null,
    sentAt: inv.status_transitions?.finalized_at ? inv.status_transitions.finalized_at * 1000 : null,
    memo: inv.description ?? "",
    footer: inv.footer ?? "",
    lines: (inv.lines?.data ?? []).map((l) => {
      const quantity = l.quantity ?? 1;
      return { description: l.description ?? "", quantity, unitAmount: quantity ? Math.round((l.amount ?? 0) / quantity) : l.amount ?? 0, amount: l.amount ?? 0 };
    }),
    hostedUrl: inv.hosted_invoice_url ?? null,
    pdfUrl: inv.invoice_pdf ?? null,
  };
}

async function maps() {
  const accounts = await billingAccounts();
  return {
    names: new Map(accounts.map((a) => [a.id, a.name])),
    byCustomer: new Map(accounts.filter((a) => a.stripeCustomerId).map((a) => [a.stripeCustomerId as string, a.id])),
  };
}

const MAX_INVOICES = 1000;

/** Every client's invoices (staff), or one client's (accountId), newest first. */
export async function listInvoices(accountId?: string): Promise<InvoiceView[]> {
  const { names, byCustomer } = await maps();
  let customer: string | undefined;
  if (accountId) {
    customer = [...byCustomer].find(([, a]) => a === accountId)?.[0];
    if (!customer) return [];
  }
  return withCache(`billing:list:${customer ?? "all"}`, 30_000, async () => {
    const out: InvoiceView[] = [];
    try {
      for await (const inv of stripe().invoices.list({ limit: 100, ...(customer ? { customer } : {}), expand: ["data.lines"] })) {
        const v = toView(inv, names, byCustomer);
        // Staff see invoices for clients in the portal; a Stripe customer from elsewhere isn't ours to show.
        if (!customer && !v.accountId) continue;
        out.push(v);
        if (out.length >= MAX_INVOICES) break;
      }
    } catch (err) {
      friendly(err);
    }
    return out;
  });
}

export async function getInvoice(id: string, accountId?: string): Promise<InvoiceView> {
  if (!/^in_\w+$/.test(id)) throw new BillingError("No such invoice.", 404);
  const { names, byCustomer } = await maps();
  let inv: Stripe.Invoice;
  try {
    inv = await stripe().invoices.retrieve(id, { expand: ["lines"] });
  } catch (err) {
    friendly(err);
  }
  const v = toView(inv, names, byCustomer);
  // A client asking about someone else's invoice gets the same answer as a missing one.
  if (!v.accountId || (accountId && v.accountId !== accountId)) throw new BillingError("No such invoice.", 404);
  return v;
}

export interface DraftInput {
  accountId: string;
  email?: string;
  lines: Array<{ description: string; quantity: number; unitAmount: number }>;
  /** Days from sending until it's due. */
  daysUntilDue: number;
  memo?: string;
  footer?: string;
  /** Send straight away (finalize and email) rather than keep as a draft. */
  send: boolean;
}

function checkLines(lines: DraftInput["lines"]) {
  if (!lines.length) throw new BillingError("Add at least one line.");
  if (lines.length > 100) throw new BillingError("That's more lines than an invoice should have.");
  for (const [i, l] of lines.entries()) {
    if (!String(l.description ?? "").trim()) throw new BillingError(`Line ${i + 1} needs a description.`);
    if (!(l.quantity > 0) || l.quantity > 100000) throw new BillingError(`Line ${i + 1}: the quantity has to be more than 0.`);
    if (!Number.isInteger(l.unitAmount) || l.unitAmount <= 0 || l.unitAmount > 100_000_000) throw new BillingError(`Line ${i + 1}: enter a price.`);
  }
}

export async function createInvoice(input: DraftInput, by: { email: string }): Promise<InvoiceView> {
  checkLines(input.lines);
  const days = Math.round(input.daysUntilDue);
  if (!(days >= 0 && days <= 365)) throw new BillingError("Pick when it's due (0 to 365 days).");
  const customer = await ensureCustomer(input.accountId, input.email);
  const s = stripe();
  try {
    const draft = await s.invoices.create({
      customer,
      collection_method: "send_invoice",
      days_until_due: days,
      currency: "usd",
      description: input.memo?.trim().slice(0, 1500) || undefined,
      footer: input.footer?.trim().slice(0, 5000) || undefined,
      pending_invoice_items_behavior: "exclude",
      auto_advance: false,
      metadata: { portal_account_id: input.accountId, created_by: by.email },
    });
    for (const l of input.lines) {
      await s.invoiceItems.create({
        customer,
        invoice: draft.id,
        description: l.description.trim().slice(0, 500),
        quantity: Math.round(l.quantity),
        unit_amount_decimal: Stripe.Decimal.from(String(l.unitAmount)),
        currency: "usd",
      });
    }
    if (input.send) await sendInvoice(draft.id as string);
    invalidate("billing:");
    return getInvoice(draft.id as string);
  } catch (err) {
    friendly(err);
  }
}

/** Finalizes a draft and has Stripe email it; for an open one, emails it again. */
export async function sendInvoice(id: string): Promise<void> {
  const s = stripe();
  try {
    const inv = await s.invoices.retrieve(id);
    if (!portalMade(inv)) throw notOurs();
    if (inv.status === "draft") await s.invoices.finalizeInvoice(id, { auto_advance: true });
    else if (inv.status !== "open") throw new BillingError("Only a draft or an unpaid invoice can be sent.");
    await s.invoices.sendInvoice(id);
  } catch (err) {
    friendly(err);
  }
  invalidate("billing:");
}

export async function voidInvoice(id: string): Promise<void> {
  try {
    const s = stripe();
    const inv = await s.invoices.retrieve(id);
    if (!portalMade(inv)) throw notOurs();
    if (inv.status === "draft") await s.invoices.del(id);
    else await s.invoices.voidInvoice(id);
  } catch (err) {
    friendly(err);
  }
  invalidate("billing:");
}

/** Paid some other way (cheque, cash, bank transfer): closes it without charging. */
export async function markPaid(id: string): Promise<void> {
  try {
    if (!portalMade(await stripe().invoices.retrieve(id))) throw notOurs();
    await stripe().invoices.pay(id, { paid_out_of_band: true });
  } catch (err) {
    friendly(err);
  }
  invalidate("billing:");
}

/** Stripe's own page for a client's cards, bank accounts and payment history. */
export async function portalUrl(accountId: string, returnUrl: string): Promise<string> {
  const a = await billingAccount(accountId);
  if (!a.stripeCustomerId) throw new BillingError("There's nothing to manage yet: Atlantis hasn't billed this account.", 409);
  try {
    const session = await stripe().billingPortal.sessions.create({ customer: a.stripeCustomerId, return_url: returnUrl });
    return session.url;
  } catch (err) {
    friendly(err);
  }
}

/** Checks a webhook really came from Stripe; returns the event. */
export function verifyWebhook(raw: string, signature: string | null): Stripe.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) throw new BillingError("No webhook secret set.", 503);
  if (!signature) throw new BillingError("Missing signature.", 400);
  try {
    return stripe().webhooks.constructEvent(raw, signature, secret);
  } catch {
    throw new BillingError("Bad signature.", 400);
  }
}

export const clearBillingCache = () => invalidate("billing:");
