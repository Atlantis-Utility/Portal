import { NextResponse } from "next/server";
import { clearBillingCache, verifyWebhook, BillingError } from "@/lib/stripe";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Stripe's webhook. Invoices are read live from Stripe, so all this does is
 * clear the short cache when one changes (paid, sent, voided, failed), so
 * the Billing page shows it straight away. Unsigned posts are refused.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  try {
    const event = verifyWebhook(raw, req.headers.get("stripe-signature"));
    if (event.type.startsWith("invoice.") || event.type.startsWith("customer.") || event.type.startsWith("payment_intent.")) {
      clearBillingCache();
    }
    return NextResponse.json({ received: true });
  } catch (err) {
    const status = err instanceof BillingError ? err.status : 400;
    return NextResponse.json({ error: err instanceof Error ? err.message : "Bad request" }, { status });
  }
}
