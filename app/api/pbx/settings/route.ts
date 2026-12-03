import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { getSettings, RECORDING, TRANSCRIPTION, updateSettings, type SettingsPatch } from "@/lib/pbx/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The phone system's settings and its 911 addresses (?account=). */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ ...(await getSettings(ctx.domain)), options: { recording: RECORDING, transcription: TRANSCRIPTION } });
  } catch (err) {
    return refuse(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as SettingsPatch;
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ settings: await updateSettings(ctx, body) });
  } catch (err) {
    return refuse(err);
  }
}
