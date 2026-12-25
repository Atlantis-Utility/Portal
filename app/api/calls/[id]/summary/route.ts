import { NextResponse, type NextRequest } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { ApiAuthError, requireEmployee } from "@/lib/api-auth";
import { callDetail, summarizeCall, summariesEnabled } from "@/lib/call-intel";
import { requireCallAccess } from "@/lib/call-access";
import { featureOn } from "@/lib/ai/features";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Writes (once) and returns a call's summary from its transcript. */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireEmployee();
    if (!summariesEnabled() || !(await featureOn(actor.accountId, "summaries"))) {
      return NextResponse.json({ error: "Call summaries aren't turned on for your account. An administrator can turn them on in Settings, under AI features." }, { status: 403 });
    }
    const { id } = await params;
    if (!/^[0-9a-f]{20,64}$/i.test(id)) return NextResponse.json({ error: "Which call?" }, { status: 400 });
    const detail = await callDetail(actor.domain, id, actor.accountId);
    if (!detail) return NextResponse.json({ error: "That call isn't in the phone system's records." }, { status: 404 });
    await requireCallAccess(detail.extensions);
    if (detail.summary) return NextResponse.json(detail.summary);
    if (!detail.transcript?.lines.length) return NextResponse.json({ error: "There's no transcript to summarize yet." }, { status: 409 });
    return NextResponse.json(await summarizeCall(actor.accountId, actor.accountName, id, detail.transcript.lines));
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof Anthropic.RateLimitError) return NextResponse.json({ error: "Too many summaries at once. Try again in a minute." }, { status: 429 });
    if (err instanceof Anthropic.AuthenticationError) return NextResponse.json({ error: "AI features aren't available right now. Contact Atlantis Utility." }, { status: 502 });
    if (err instanceof Anthropic.APIError) return NextResponse.json({ error: `Couldn't write the summary (${err.status}).` }, { status: 502 });
    console.error("[calls:summary]", err);
    return NextResponse.json({ error: err instanceof Error ? err.message : "Couldn't write the summary." }, { status: 500 });
  }
}
