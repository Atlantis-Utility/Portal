import { NextResponse } from "next/server";
import { setMenuGreeting } from "@/lib/pbx/attendants";
import type { AudioInput } from "@/lib/pbx/audio";
import { refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sets the menu's greeting: { script, voice? } (text to speech) or { script, file: { base64, type } }. */
export async function PUT(req: Request, { params }: { params: Promise<{ user: string }> }) {
  try {
    const body = (await req.json().catch(() => ({}))) as AudioInput;
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { user } = await params;
    return NextResponse.json({ file: await setMenuGreeting(ctx, user, { script: String(body.script ?? ""), voice: body.voice, file: body.file }) });
  } catch (err) {
    return refuse(err);
  }
}
