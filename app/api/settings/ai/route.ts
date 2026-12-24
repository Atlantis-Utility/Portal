import { NextResponse } from "next/server";
import { ApiAuthError, requireAdmin } from "@/lib/api-auth";
import { aiEnabled } from "@/lib/ai/assistant";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The assistant's on/off for the account an administrator is working in. */
export async function GET() {
  try {
    const actor = await requireAdmin();
    const { data, error } = await createServiceRoleClient().from("accounts").select("ai_assistant").eq("id", actor.accountId).maybeSingle();
    return NextResponse.json({ on: Boolean((data as { ai_assistant?: boolean } | null)?.ai_assistant), available: aiEnabled(), missing: Boolean(error) });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}

export async function PUT(req: Request) {
  try {
    const actor = await requireAdmin();
    const body = (await req.json().catch(() => ({}))) as { on?: boolean };
    const { error } = await createServiceRoleClient().from("accounts").update({ ai_assistant: Boolean(body.on) }).eq("id", actor.accountId);
    if (error) return NextResponse.json({ error: /ai_assistant/.test(error.message) ? "Run supabase/migration-ai-assistant.sql first." : "Couldn't save that. Try again." }, { status: error ? 409 : 500 });
    return NextResponse.json({ on: Boolean(body.on) });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    throw err;
  }
}
