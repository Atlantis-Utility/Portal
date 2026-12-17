import { NextResponse } from "next/server";
import { billingActor, refuse } from "@/lib/billing-api";
import { portalUrl } from "@/lib/stripe";
import { appOrigin } from "@/lib/app-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A one-time link to Stripe's portal for this account's cards, bank accounts and payment history. */
export async function POST(req: Request) {
  try {
    const { actor } = await billingActor();
    return NextResponse.json({ url: await portalUrl(actor.accountId, `${appOrigin(req)}/billing`) });
  } catch (err) {
    return refuse(err);
  }
}
