import "server-only";
import type Stripe from "stripe";
import { BillingError, billingAccount, billingAccounts, ensureCustomer, portalMade, stripe, clearBillingCache } from "./stripe";
import { CATALOG, PLANS, catalogItem, keyOfLookup, lookupKey } from "./billing-catalog";
import { withCache, invalidate } from "./server-cache";

/**
 * The catalog's prices in Stripe, and each client's monthly subscription:
 * their plan × users plus add-ons, invoiced by Stripe every month — emailed
 * to pay, or charged to the saved card or bank (autopay). Changes mid-month
 * are prorated onto the next invoice.
 */

function friendly(err: unknown): never {
  if (err instanceof BillingError) throw err;
  const e = err as { type?: string; message?: string; statusCode?: number };
  if (e?.type?.startsWith("Stripe")) throw new BillingError(e.message ?? "Stripe refused that.", e.statusCode && e.statusCode < 500 ? 400 : 502);
  throw err;
}

// ── Catalog prices ───────────────────────────────────────────────────────

export interface CatalogPrice { key: string; priceId: string | null; productId: string | null; unitAmount: number | null }

async function readPrices(): Promise<Map<string, CatalogPrice>> {
  return withCache("billing:catalog", 120_000, async () => {
    const out = new Map<string, CatalogPrice>(CATALOG.map((c) => [c.key, { key: c.key, priceId: null, productId: null, unitAmount: null }]));
    const keys = CATALOG.filter((c) => !c.custom).map((c) => lookupKey(c.key));
    try {
      for (let i = 0; i < keys.length; i += 10) {
        const res = await stripe().prices.list({ lookup_keys: keys.slice(i, i + 10), active: true, limit: 10 });
        for (const p of res.data) {
          const key = keyOfLookup(p.lookup_key);
          if (key) out.set(key, { key, priceId: p.id, productId: typeof p.product === "string" ? p.product : p.product.id, unitAmount: p.unit_amount });
        }
      }
      // Enterprise has no standing price, only its product.
      const ent = await stripe().products.search({ query: "metadata['portal_catalog_key']:'enterprise'", limit: 1 }).catch(() => null);
      const e = ent?.data?.[0];
      if (e) out.set("enterprise", { key: "enterprise", priceId: null, productId: e.id, unitAmount: null });
    } catch (err) {
      friendly(err);
    }
    return out;
  });
}

async function productFor(key: string): Promise<string> {
  const known = (await readPrices()).get(key)?.productId;
  if (known) return known;
  const item = catalogItem(key);
  if (!item) throw new BillingError("Unknown catalog item.");
  try {
    const found = await stripe().products.search({ query: `metadata['portal_catalog_key']:'${key}'`, limit: 1 });
    if (found.data[0]) return found.data[0].id;
    const p = await stripe().products.create(
      { name: item.kind === "plan" ? `${item.name} plan` : item.name, description: item.blurb, metadata: { portal_catalog_key: key } },
      { idempotencyKey: `portal-product-${key}` },
    );
    return p.id;
  } catch (err) {
    friendly(err);
  }
}

/** Sets an item's monthly price. Clients already on the old price keep it until their subscription is saved again. */
export async function setCatalogPrice(key: string, cents: number): Promise<void> {
  const item = catalogItem(key);
  if (!item || item.custom) throw new BillingError("That item is priced per client.");
  if (!Number.isInteger(cents) || cents <= 0 || cents > 10_000_000) throw new BillingError("Enter a price.");
  const product = await productFor(key);
  try {
    // Never move a lookup key off a price the portal didn't make.
    const holder = (await stripe().prices.list({ lookup_keys: [lookupKey(key)], limit: 1 })).data[0];
    const holderProduct = holder && (typeof holder.product === "string" ? holder.product : holder.product.id);
    if (holder && holderProduct !== product) throw new BillingError(`A Stripe price outside the portal already uses ${lookupKey(key)}. Nothing was changed.`, 409);
    await stripe().prices.create({
      product,
      currency: "usd",
      unit_amount: cents,
      recurring: { interval: "month" },
      lookup_key: lookupKey(key),
      transfer_lookup_key: true,
      nickname: `${item.name} monthly`,
    });
  } catch (err) {
    friendly(err);
  }
  invalidate("billing:");
}

/** Every catalog item with its current price; plans missing from Stripe get the website's price on first use. */
export async function catalog(): Promise<Array<{ key: string; unitAmount: number | null }>> {
  let prices = await readPrices();
  const missing = PLANS.filter((p) => !p.custom && p.listPrice && !prices.get(p.key)?.priceId);
  if (missing.length) {
    for (const p of missing) await setCatalogPrice(p.key, p.listPrice as number);
    prices = await readPrices();
  }
  return CATALOG.map((c) => ({ key: c.key, unitAmount: prices.get(c.key)?.unitAmount ?? null }));
}

// ── Subscriptions ────────────────────────────────────────────────────────

export interface SubLine { key: string; name: string; quantity: number; unitAmount: number; itemId: string; priceId: string }

export interface SubscriptionView {
  id: string;
  accountId: string;
  status: string;
  plan: string;
  users: number;
  lines: SubLine[];
  /** Cents a month, before tax. */
  monthly: number;
  nextBillAt: number | null;
  autopay: boolean;
  daysUntilDue: number | null;
  cancelAt: number | null;
  /** The client has a card or bank saved as their default. */
  hasPaymentMethod: boolean;
}

const LIVE = new Set(["active", "trialing", "past_due", "unpaid", "incomplete"]);

function toView(sub: Stripe.Subscription, accountId: string, hasPaymentMethod: boolean): SubscriptionView {
  const lines: SubLine[] = sub.items.data.map((it) => {
    const price = it.price;
    const product = typeof price.product === "string" ? null : (price.product as Stripe.Product);
    const key = keyOfLookup(price.lookup_key) || (product && !("deleted" in product) ? String(product.metadata?.portal_catalog_key ?? "") : "") || String(price.metadata?.portal_catalog_key ?? "");
    return {
      key,
      name: catalogItem(key)?.name ?? product?.name ?? "Item",
      quantity: it.quantity ?? 1,
      unitAmount: price.unit_amount ?? 0,
      itemId: it.id,
      priceId: price.id,
    };
  });
  const planLine = lines.find((l) => catalogItem(l.key)?.kind === "plan");
  const periodEnds = sub.items.data.map((it) => it.current_period_end).filter(Boolean);
  return {
    id: sub.id,
    accountId,
    status: sub.status,
    plan: planLine?.key ?? "",
    users: planLine?.quantity ?? 0,
    lines,
    monthly: lines.reduce((n, l) => n + l.unitAmount * l.quantity, 0),
    nextBillAt: periodEnds.length ? Math.min(...periodEnds) * 1000 : null,
    autopay: sub.collection_method === "charge_automatically",
    daysUntilDue: sub.days_until_due ?? null,
    cancelAt: sub.cancel_at ? sub.cancel_at * 1000 : null,
    hasPaymentMethod,
  };
}

async function hasDefaultPayment(customerId: string): Promise<boolean> {
  try {
    const c = await stripe().customers.retrieve(customerId);
    if ("deleted" in c && c.deleted) return false;
    return Boolean((c as Stripe.Customer).invoice_settings?.default_payment_method || (c as Stripe.Customer).default_source);
  } catch {
    return false;
  }
}

async function liveSubscription(customerId: string): Promise<Stripe.Subscription | null> {
  const res = await stripe().subscriptions.list({ customer: customerId, status: "all", limit: 20, expand: ["data.items.data.price.product"] });
  return res.data.find((s) => LIVE.has(s.status)) ?? null;
}

export async function subscriptionFor(accountId: string): Promise<SubscriptionView | null> {
  const a = await billingAccount(accountId);
  if (!a.stripeCustomerId) return null;
  return withCache(`billing:sub:${accountId}`, 30_000, async () => {
    try {
      const sub = await liveSubscription(a.stripeCustomerId as string);
      return sub ? toView(sub, accountId, await hasDefaultPayment(a.stripeCustomerId as string)) : null;
    } catch (err) {
      friendly(err);
    }
  });
}

/** Every client's live subscription, for the staff overview. */
export async function allSubscriptions(): Promise<SubscriptionView[]> {
  const accounts = await billingAccounts();
  const byCustomer = new Map(accounts.filter((a) => a.stripeCustomerId).map((a) => [a.stripeCustomerId as string, a.id]));
  return withCache("billing:subs", 30_000, async () => {
    const out: SubscriptionView[] = [];
    try {
      for await (const sub of stripe().subscriptions.list({ status: "all", limit: 100, expand: ["data.items.data.price.product", "data.customer"] })) {
        if (!LIVE.has(sub.status)) continue;
        const customer = sub.customer as Stripe.Customer | Stripe.DeletedCustomer | string;
        const customerId = typeof customer === "string" ? customer : customer.id;
        const accountId = byCustomer.get(customerId);
        if (!accountId) continue;
        const pm = typeof customer !== "string" && !("deleted" in customer && customer.deleted)
          ? Boolean((customer as Stripe.Customer).invoice_settings?.default_payment_method || (customer as Stripe.Customer).default_source)
          : false;
        out.push(toView(sub, accountId, pm));
      }
    } catch (err) {
      friendly(err);
    }
    return out;
  });
}

export interface SubscriptionInput {
  accountId: string;
  email?: string;
  plan: string;
  users: number;
  /** Enterprise only: the per-user monthly price in cents. */
  customPlanPrice?: number;
  addons: Record<string, number>;
  autopay: boolean;
  daysUntilDue: number;
}

export async function saveSubscription(input: SubscriptionInput, by: { email: string }): Promise<SubscriptionView> {
  const plan = catalogItem(input.plan);
  if (!plan || plan.kind !== "plan") throw new BillingError("Pick a plan.");
  const users = Math.round(input.users);
  if (!(users >= 1 && users <= 10000)) throw new BillingError("Enter how many users.");
  const customer = await ensureCustomer(input.accountId, input.email);
  const prices = await readPrices();
  if (input.autopay && !(await hasDefaultPayment(customer))) {
    throw new BillingError("Autopay needs a card or bank account saved by the client first (Billing → Payment methods). Email the invoices until then.", 409);
  }

  // What the subscription should hold, by catalog key.
  type Want = { key: string; quantity: number; price?: string; price_data?: Stripe.SubscriptionCreateParams.Item.PriceData };
  const want: Want[] = [];
  if (plan.custom) {
    const cents = Math.round(input.customPlanPrice ?? 0);
    if (!(cents > 0)) throw new BillingError("Enter the Enterprise price per user.");
    want.push({ key: plan.key, quantity: users, price_data: { currency: "usd", product: await productFor(plan.key), unit_amount: cents, recurring: { interval: "month" } } });
  } else {
    let priceId = prices.get(plan.key)?.priceId;
    if (!priceId) { await catalog(); priceId = (await readPrices()).get(plan.key)?.priceId; }
    if (!priceId) throw new BillingError(`${plan.name} has no price yet.`);
    want.push({ key: plan.key, quantity: users, price: priceId });
  }
  for (const [key, qty] of Object.entries(input.addons ?? {})) {
    const q = Math.round(qty);
    if (!q) continue;
    const item = catalogItem(key);
    if (!item || item.kind !== "addon") throw new BillingError("Unknown add-on.");
    if (q < 0 || q > 10000) throw new BillingError(`${item.name}: enter how many.`);
    const priceId = prices.get(key)?.priceId;
    if (!priceId) throw new BillingError(`${item.name} has no price yet. Set it in Billing → Catalog first.`);
    want.push({ key, quantity: q, price: priceId });
  }

  const days = Math.max(0, Math.min(90, Math.round(input.daysUntilDue)));
  const s = stripe();
  try {
    const existing = await liveSubscription(customer);
    const collection = input.autopay
      ? { collection_method: "charge_automatically" as const }
      : { collection_method: "send_invoice" as const, days_until_due: days };
    if (existing && !portalMade(existing)) throw new BillingError("This client has a subscription set up in Stripe outside the portal, so the portal leaves it alone. Change it in Stripe.", 409);
    if (!existing) {
      await s.subscriptions.create({
        customer,
        items: want.map((w) => (w.price ? { price: w.price, quantity: w.quantity } : { price_data: w.price_data, quantity: w.quantity })),
        ...collection,
        proration_behavior: "create_prorations",
        metadata: { portal_account_id: input.accountId, set_by: by.email },
      });
    } else {
      const current = toView(existing, input.accountId, false).lines;
      const items: Stripe.SubscriptionUpdateParams.Item[] = [];
      const plans = new Set(PLANS.map((p) => p.key));
      for (const w of want) {
        // A plan change replaces whichever plan line is there.
        const have = current.find((c) => c.key === w.key) ?? (plans.has(w.key) ? current.find((c) => plans.has(c.key)) : undefined);
        if (have) {
          items.push(w.price ? { id: have.itemId, price: w.price, quantity: w.quantity } : { id: have.itemId, price_data: w.price_data, quantity: w.quantity });
        } else {
          items.push(w.price ? { price: w.price, quantity: w.quantity } : { price_data: w.price_data, quantity: w.quantity });
        }
      }
      const kept = new Set(items.map((i) => i.id).filter(Boolean));
      for (const c of current) if (!kept.has(c.itemId)) items.push({ id: c.itemId, deleted: true });
      await s.subscriptions.update(existing.id, {
        items,
        ...collection,
        cancel_at_period_end: false,
        proration_behavior: "create_prorations",
        metadata: { portal_account_id: input.accountId, set_by: by.email },
      });
    }
  } catch (err) {
    friendly(err);
  }
  invalidate("billing:");
  clearBillingCache();
  const view = await subscriptionFor(input.accountId);
  if (!view) throw new BillingError("Saved, but Stripe hasn't shown it yet. Refresh in a moment.", 502);
  return view;
}

/** Stops billing: at the end of the paid month (default), or straight away. */
export async function cancelSubscription(accountId: string, now = false): Promise<void> {
  const a = await billingAccount(accountId);
  if (!a.stripeCustomerId) throw new BillingError("No subscription.", 404);
  try {
    const sub = await liveSubscription(a.stripeCustomerId);
    if (!sub) throw new BillingError("No subscription.", 404);
    if (!portalMade(sub)) throw new BillingError("That subscription was set up in Stripe outside the portal. Cancel it in Stripe.", 409);
    if (now) await stripe().subscriptions.cancel(sub.id, { prorate: true, invoice_now: true });
    else await stripe().subscriptions.update(sub.id, { cancel_at_period_end: true });
  } catch (err) {
    friendly(err);
  }
  invalidate("billing:");
}
