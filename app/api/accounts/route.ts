import { NextResponse } from "next/server";
import { requireStaffAdmin } from "@/lib/api-auth";
import { listAccounts, syncAccounts } from "@/lib/accounts";
import { refuse } from "@/lib/accounts-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Customer accounts. Atlantis administrators only: a customer's own
 * administrator gets a 403 here whatever they send.
 *
 * Every RingLogix customer is listed, already an account (syncAccounts);
 * staff only decide who gets access to each.
 */
export async function GET() {
  try {
    const actor = await requireStaffAdmin();
    await syncAccounts(actor.email);
    return NextResponse.json({ accounts: await listAccounts() });
  } catch (err) {
    return refuse(err);
  }
}
