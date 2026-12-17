import { NextResponse } from "next/server";
import { billingActor, refuse, requireBillingStaff } from "@/lib/billing-api";
import { cancelSubscription, saveSubscription, subscriptionFor } from "@/lib/billing-subscriptions";
import { BillingError } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

type Ctx = { params: Promise<{ accountId: string }> };

/** One client's subscription; a client may read only their own. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { accountId } = await params;
    const { actor, staff } = await billingActor();
    if (!staff && accountId !== actor.accountId) throw new BillingError("No such subscription.", 404);
    return NextResponse.json({ subscription: await subscriptionFor(accountId) });
  } catch (err) {
    return refuse(err);
  }
}

/**
 * Starts or changes a client's subscription (staff):
 * { email?, plan, users, customPlanPrice?, addons: { key: quantity }, autopay, daysUntilDue }.
 */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const actor = await requireBillingStaff();
    const { accountId } = await params;
    const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const addons = (b.addons && typeof b.addons === "object" ? b.addons : {}) as Record<string, unknown>;
    const subscription = await saveSubscription({
      accountId,
      email: b.email ? String(b.email) : undefined,
      plan: String(b.plan ?? ""),
      users: Number(b.users),
      customPlanPrice: b.customPlanPrice !== undefined ? Number(b.customPlanPrice) : undefined,
      addons: Object.fromEntries(Object.entries(addons).map(([k, v]) => [k, Number(v) || 0])),
      autopay: b.autopay === true,
      daysUntilDue: Number(b.daysUntilDue ?? 15),
    }, { email: actor.email });
    console.log(`[billing] ${actor.email} set the subscription for ${accountId}: ${subscription.plan} × ${subscription.users}`);
    return NextResponse.json({ subscription });
  } catch (err) {
    return refuse(err);
  }
}

/** Stops billing (staff): at the end of the paid month, or ?now=1 straight away. */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const actor = await requireBillingStaff();
    const { accountId } = await params;
    const now = new URL(req.url).searchParams.get("now") === "1";
    await cancelSubscription(accountId, now);
    console.log(`[billing] ${actor.email} cancelled ${accountId}'s subscription${now ? " now" : " at period end"}`);
    return NextResponse.json({ subscription: await subscriptionFor(accountId) });
  } catch (err) {
    return refuse(err);
  }
}
