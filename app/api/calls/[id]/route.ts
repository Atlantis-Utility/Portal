import { NextResponse, type NextRequest } from "next/server";
import { ApiAuthError, requireEmployee } from "@/lib/api-auth";
import { callDetail } from "@/lib/call-intel";
import { callTaskFor } from "@/lib/call-tasks";
import { requireCallAccess } from "@/lib/call-access";
import { ringlogixFailure } from "@/lib/ringlogix-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One call's recording (whether there is one), transcript and summary. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireEmployee();
    const { id } = await params;
    if (!/^[0-9a-f]{20,64}$/i.test(id)) return NextResponse.json({ error: "Which call?" }, { status: 400 });
    const detail = await callDetail(actor.domain, id, actor.accountId);
    if (!detail) return NextResponse.json({ error: "That call isn't in RingLogix's records." }, { status: 404 });
    await requireCallAccess(detail.extensions);
    // What Claude made of the call, if call -> task has looked at it.
    const aiTask = await callTaskFor(actor.accountId, id).catch(() => null);
    return NextResponse.json({ ...detail, aiTask }, { headers: { "Cache-Control": "private, max-age=60" } });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return ringlogixFailure(err);
  }
}
