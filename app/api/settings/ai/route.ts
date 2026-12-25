import { NextResponse } from "next/server";
import { ApiAuthError, requireAdmin } from "@/lib/api-auth";
import { aiEnabled } from "@/lib/ai/assistant";
import { AI_FEATURES, aiFeatures, setFeature, type AiFeature } from "@/lib/ai/features";
import { recordEvent } from "@/lib/portal-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LABEL: Record<AiFeature, string> = { assistant: "AI assistant", summaries: "Call summaries", call_tasks: "Follow-up tasks from calls" };

/**
 * The account's AI features (Settings -> AI features). `on` and `missing`
 * stay as the assistant's own, for the ERP's switch, which reads only that.
 */
export async function GET() {
  try {
    const actor = await requireAdmin();
    const f = await aiFeatures(actor.accountId);
    return NextResponse.json({ on: f.on.assistant, missing: f.missing.includes("assistant"), features: f.on, missingFeatures: f.missing, available: aiEnabled() });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}

/** Turn one feature on or off: `{ feature, on }`; without `feature`, the assistant. */
export async function PUT(req: Request) {
  try {
    const actor = await requireAdmin();
    const body = (await req.json().catch(() => ({}))) as { feature?: string; on?: boolean };
    const feature = (body.feature ?? "assistant") as AiFeature;
    if (!AI_FEATURES.includes(feature)) return NextResponse.json({ error: "Which feature?" }, { status: 400 });
    const on = Boolean(body.on);
    const err = await setFeature(actor.accountId, feature, on);
    if (err === "missing") return NextResponse.json({ error: "Run supabase/migration-ai-features.sql first." }, { status: 409 });
    if (err) return NextResponse.json({ error: "Couldn't save that. Try again." }, { status: 500 });
    await recordEvent({ accountId: actor.accountId, actor: { email: actor.email }, kind: "ai.changed", title: `${LABEL[feature]} turned ${on ? "on" : "off"}`, href: "/settings" }).catch(() => {});
    return NextResponse.json({ on, feature });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
