import { NextResponse } from "next/server";
import { tenantDomain } from "@/lib/tenancy";
import { ApiAuthError, requirePageAccess } from "@/lib/api-auth";
import { isConfigured } from "@/lib/ringlogix";
import { ringlogixFailure } from "@/lib/ringlogix-response";
import { loadLiveCalls } from "@/lib/inbox";
import { callerSeesAllCalls } from "@/lib/call-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The calls happening right now on the caller's own phone system, for
 * administrators and people with the "See every extension and live calls"
 * permission (lib/call-access.ts).
 */
export async function GET() {
  try {
    await requirePageAccess("/inbox");
    if (!(await callerSeesAllCalls())) return NextResponse.json({ error: "You need the \"See every extension and live calls\" permission." }, { status: 403 });
    if (!isConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
    return NextResponse.json({ calls: await loadLiveCalls(await tenantDomain()), at: Date.now() });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return ringlogixFailure(err);
  }
}
