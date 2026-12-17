import { NextResponse } from "next/server";
import { billingActor, refuse, requireBillingStaff } from "@/lib/billing-api";
import { getInvoice, markPaid, sendInvoice, voidInvoice, BillingError } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** One invoice; a client only ever gets their own. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { id } = await params;
    const { actor, staff } = await billingActor();
    const invoice = await getInvoice(id, staff ? undefined : actor.accountId);
    if (!staff && invoice.status === "draft") throw new BillingError("No such invoice.", 404);
    return NextResponse.json({ invoice });
  } catch (err) {
    return refuse(err);
  }
}

/** Staff actions: { do: "send" | "void" | "paid" }. Send also resends an unpaid one. */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const actor = await requireBillingStaff();
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as { do?: string };
    await getInvoice(id); // exists and belongs to a portal client
    if (body.do === "send") await sendInvoice(id);
    else if (body.do === "void") await voidInvoice(id);
    else if (body.do === "paid") await markPaid(id);
    else throw new BillingError("Unknown action.");
    console.log(`[billing] ${actor.email} ${body.do} ${id}`);
    const invoice = body.do === "void" ? await getInvoice(id).catch(() => null) : await getInvoice(id);
    return NextResponse.json({ invoice });
  } catch (err) {
    return refuse(err);
  }
}
