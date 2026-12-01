import { NextResponse } from "next/server";
import { tenantDomain } from "@/lib/tenancy";
import { ApiAuthError, requirePageAccess } from "@/lib/api-auth";
import { isConfigured } from "@/lib/ringlogix";
import { ringlogixFailure } from "@/lib/ringlogix-response";
import { loadLiveCalls } from "@/lib/inbox";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The calls happening right now on the caller's own phone system. Whoever
 * can open the Inbox (which already shows every extension's calls) can see
 * them; the dashboard shows them to the same people.
 */
export async function GET() {
  try {
    await requirePageAccess("/inbox");
    if (!isConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
    return NextResponse.json({ calls: await loadLiveCalls(await tenantDomain()), at: Date.now() });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return ringlogixFailure(err);
  }
}
