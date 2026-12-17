import { NextResponse } from "next/server";
import { requireStaffAdmin } from "@/lib/api-auth";
import { domainsWithNumbers, listAccounts, resellerDomains, syncAccounts } from "@/lib/accounts";
import { refuse } from "@/lib/accounts-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Customer accounts. Atlantis administrators only: a customer's own
 * administrator gets a 403 here whatever they send.
 *
 * Every RingLogix customer is an account (syncAccounts); only the live ones
 * are listed. Closed customers are left out: a domain with no phone users,
 * or with no phone numbers left (a terminated customer's are released).
 * Atlantis, anyone already given portal access, and suspended accounts are
 * always listed. If RingLogix can't be read, nothing is hidden.
 */
export async function GET() {
  try {
    const actor = await requireStaffAdmin();
    await syncAccounts(actor.email);
    const [accounts, domains, numbered] = await Promise.all([
      listAccounts(),
      resellerDomains().catch(() => null),
      domainsWithNumbers().catch(() => null),
    ]);
    if (!domains) return NextResponse.json({ accounts, hidden: 0 });
    const phoneUsers = new Map(domains.map((d) => [d.domain, d.users]));
    const open = (domain: string) => (phoneUsers.get(domain) ?? 0) > 0 && (!numbered || numbered.has(domain));
    const live = accounts.filter((a) => a.isHome || a.users > 0 || a.status === "suspended" || open(a.domain));
    return NextResponse.json({ accounts: live, hidden: accounts.length - live.length });
  } catch (err) {
    return refuse(err);
  }
}
