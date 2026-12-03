import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { updateNumber, type NumberPatch } from "@/lib/pbx/numbers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** { label?, enabled?, route?: { kind: "user" | "voicemail" | "hangup", to? } } */
export async function PATCH(req: Request, { params }: { params: Promise<{ number: string }> }) {
  try {
    const body = (await req.json().catch(() => ({}))) as NumberPatch;
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { number } = await params;
    return NextResponse.json({ number: await updateNumber(ctx, number, body) });
  } catch (err) {
    return refuse(err);
  }
}
