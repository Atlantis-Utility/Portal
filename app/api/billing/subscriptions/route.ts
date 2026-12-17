import { NextResponse } from "next/server";
import { refuse, requireBillingStaff } from "@/lib/billing-api";
import { allSubscriptions } from "@/lib/billing-subscriptions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Every client's live subscription (staff). */
export async function GET() {
  try {
    await requireBillingStaff();
    return NextResponse.json({ subscriptions: await allSubscriptions() });
  } catch (err) {
    return refuse(err);
  }
}
