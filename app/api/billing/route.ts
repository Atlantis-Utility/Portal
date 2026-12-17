import { NextResponse } from "next/server";
import { billingActor, refuse, requireBillingStaff } from "@/lib/billing-api";
import { subscriptionFor } from "@/lib/billing-subscriptions";
import { billingAccounts, createInvoice, listInvoices, stripeConfigured, stripeTestMode, suggestedEmail, BillingError } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Invoices. Staff get every client's, the client list and (with
 * ?suggest=<accountId>) a billing email to start from; a client gets only
 * their own.
 */
export async function GET(req: Request) {
  try {
    const { actor, staff } = await billingActor();
    if (!stripeConfigured()) return NextResponse.json({ configured: false, staff, invoices: [], accounts: [] });
    const suggest = new URL(req.url).searchParams.get("suggest");
    if (suggest) {
      if (!staff) throw new BillingError("Not allowed.", 403);
      const a = (await billingAccounts()).find((x) => x.id === suggest);
      return NextResponse.json({ email: a?.billingEmail || (await suggestedEmail(suggest)) });
    }
    if (staff) {
      const [invoices, accounts] = await Promise.all([listInvoices(), billingAccounts()]);
      return NextResponse.json({
        configured: true,
        testMode: stripeTestMode(),
        staff: true,
        invoices,
        accounts: accounts.filter((a) => !a.isHome).map((a) => ({ id: a.id, name: a.name, billingEmail: a.billingEmail, billed: Boolean(a.stripeCustomerId) })),
      });
    }
    const [invoices, accounts, subscription] = await Promise.all([
      listInvoices(actor.accountId), billingAccounts(), subscriptionFor(actor.accountId).catch(() => null),
    ]);
    const mine = accounts.find((a) => a.id === actor.accountId);
    return NextResponse.json({
      configured: true,
      testMode: stripeTestMode(),
      staff: false,
      // Drafts are Atlantis's work in progress; a client sees what was sent.
      invoices: invoices.filter((i) => i.status !== "draft"),
      billed: Boolean(mine?.stripeCustomerId),
      billingEmail: mine?.billingEmail ?? "",
      subscription,
    });
  } catch (err) {
    return refuse(err);
  }
}

/** A new invoice (staff): { accountId, email?, lines: [{description, quantity, unitAmount (cents)}], daysUntilDue, memo?, footer?, send }. */
export async function POST(req: Request) {
  try {
    const actor = await requireBillingStaff();
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const lines = Array.isArray(body.lines) ? (body.lines as Array<Record<string, unknown>>) : [];
    const invoice = await createInvoice({
      accountId: String(body.accountId ?? ""),
      email: body.email ? String(body.email) : undefined,
      lines: lines.map((l) => ({ description: String(l.description ?? ""), quantity: Number(l.quantity), unitAmount: Math.round(Number(l.unitAmount)) })),
      daysUntilDue: Number(body.daysUntilDue ?? 30),
      memo: body.memo ? String(body.memo) : undefined,
      footer: body.footer ? String(body.footer) : undefined,
      send: body.send === true,
    }, { email: actor.email });
    console.log(`[billing] ${actor.email} ${body.send ? "sent" : "drafted"} ${invoice.id} to ${invoice.accountName}`);
    return NextResponse.json({ invoice }, { status: 201 });
  } catch (err) {
    return refuse(err);
  }
}
