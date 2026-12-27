import { NextRequest, NextResponse } from "next/server";
import { ApiAuthError, requireEmployee } from "@/lib/api-auth";
import { registerDevice, removeDevice } from "@/lib/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The portal app (mobile/) reports its push token here after the person
 * allows notifications, and takes it off again on sign-out.
 */
export async function POST(req: NextRequest) {
  try {
    const actor = await requireEmployee();
    const body = (await req.json().catch(() => ({}))) as { token?: string; platform?: string; appVersion?: string };
    const token = String(body.token ?? "").trim();
    const platform = body.platform === "ios" ? "ios" : body.platform === "android" ? "android" : null;
    if (!token || token.length > 4096 || !platform) {
      return NextResponse.json({ error: "A device token and platform are required." }, { status: 400 });
    }
    await registerDevice({ token, platform, accountId: actor.accountId, email: actor.email, appVersion: body.appVersion });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    // Database errors are plain objects, not Errors.
    const msg = (err as { message?: string } | null)?.message ?? String(err);
    if (/push_devices/.test(msg)) return NextResponse.json({ error: "Run supabase/migration-push.sql first." }, { status: 503 });
    console.error("[push] register failed:", msg);
    return NextResponse.json({ error: "Couldn't register this phone." }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const actor = await requireEmployee();
    const body = (await req.json().catch(() => ({}))) as { token?: string };
    if (body.token) await removeDevice(String(body.token), actor.email);
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ ok: true });
  }
}
