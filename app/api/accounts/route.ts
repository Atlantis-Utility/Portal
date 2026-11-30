import { NextResponse, type NextRequest } from "next/server";
import { requireStaffAdmin } from "@/lib/api-auth";
import { createAccount, listAccounts, resellerDomains } from "@/lib/accounts";
import { refuse } from "@/lib/accounts-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Customer accounts. Atlantis administrators only: a customer's own
 * administrator gets a 403 here whatever they send.
 */

/** The accounts, and (with ?domains=1) every customer domain in RingLogix to link. */
export async function GET(req: NextRequest) {
  try {
    await requireStaffAdmin();
    const accounts = await listAccounts();
    if (req.nextUrl.searchParams.get("domains") !== "1") return NextResponse.json({ accounts });
    const linked = new Set(accounts.map((a) => a.domain));
    const domains = (await resellerDomains()).map((d) => ({ ...d, linked: linked.has(d.domain) }));
    return NextResponse.json({ accounts, domains });
  } catch (err) {
    return refuse(err);
  }
}

/** Links a customer: { domain, name? }. */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireStaffAdmin();
    const body = (await req.json().catch(() => ({}))) as { domain?: string; name?: string };
    const account = await createAccount({ domain: String(body.domain ?? ""), name: String(body.name ?? ""), by: actor.email });
    console.log(`[accounts] ${actor.email} linked ${account.domain} as "${account.name}"`);
    return NextResponse.json({ account }, { status: 201 });
  } catch (err) {
    return refuse(err);
  }
}
