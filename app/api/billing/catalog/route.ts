import { NextResponse } from "next/server";
import { refuse, requireBillingStaff } from "@/lib/billing-api";
import { catalog, setCatalogPrice } from "@/lib/billing-subscriptions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The plans and add-ons with their current monthly prices (staff). */
export async function GET() {
  try {
    await requireBillingStaff();
    return NextResponse.json({ prices: await catalog() });
  } catch (err) {
    return refuse(err);
  }
}

/** Sets one item's monthly price: { key, unitAmount (cents) }. */
export async function PUT(req: Request) {
  try {
    const actor = await requireBillingStaff();
    const body = (await req.json().catch(() => ({}))) as { key?: string; unitAmount?: number };
    await setCatalogPrice(String(body.key ?? ""), Math.round(Number(body.unitAmount)));
    console.log(`[billing] ${actor.email} priced ${body.key} at ${body.unitAmount}`);
    return NextResponse.json({ prices: await catalog() });
  } catch (err) {
    return refuse(err);
  }
}
