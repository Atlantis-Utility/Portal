import { NextResponse } from "next/server";
import { requireStaffAdmin } from "@/lib/api-auth";
import { listAccounts, resellerDomains, syncAccounts } from "@/lib/accounts";
import { refuse } from "@/lib/accounts-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Customer accounts. Atlantis administrators only: a customer's own
 * administrator gets a 403 here whatever they send.
 *
 * Every RingLogix customer is an account (syncAccounts); only the live ones
 * are listed: a domain with no phone users set up in RingLogix is a closed
 * or test domain. Atlantis, anyone already given portal access, and
 * suspended accounts are always listed. If RingLogix can't be read, nothing
 * is hidden.
 */
export async function GET() {
  try {
    const actor = await requireStaffAdmin();
    await syncAccounts(actor.email);
    const [accounts, domains] = await Promise.all([listAccounts(), resellerDomains().catch(() => null)]);
    if (!domains) return NextResponse.json({ accounts, hidden: 0 });
    const phoneUsers = new Map(domains.map((d) => [d.domain, d.users]));
    const live = accounts.filter((a) => a.isHome || a.users > 0 || a.status === "suspended" || (phoneUsers.get(a.domain) ?? 0) > 0);
    return NextResponse.json({ accounts: live, hidden: accounts.length - live.length });
  } catch (err) {
    return refuse(err);
  }
}
