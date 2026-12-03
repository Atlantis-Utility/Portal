import { NextResponse } from "next/server";
import { deleteAudio, replaceAudio, type AudioInput, type AudioKind } from "@/lib/pbx/audio";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ index: string }> };

function parse(q: URLSearchParams, index: string): { kind: AudioKind; user?: string; i: number } {
  const kind = q.get("kind");
  if (kind !== "greeting" && kind !== "moh") throw new PbxError("Greetings or hold music?");
  const user = q.get("user") ?? "";
  if (user && !/^\d{2,6}$/.test(user)) throw new PbxError("Which extension?");
  const i = Number(index);
  if (!Number.isInteger(i) || i < 1 || i > 99) throw new PbxError("Which recording?");
  return { kind, user: user || undefined, i };
}

/** Replaces one recording (?kind=&user=): { script, voice? } or { script, file }. */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const q = new URL(req.url).searchParams;
    const body = (await req.json().catch(() => ({}))) as AudioInput;
    const ctx = await requireSystem(q.get("account"));
    const { kind, user, i } = parse(q, (await params).index);
    return NextResponse.json({ file: await replaceAudio(ctx, kind, i, { script: String(body.script ?? ""), voice: body.voice, file: body.file }, user) });
  } catch (err) {
    return refuse(err);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const q = new URL(req.url).searchParams;
    const ctx = await requireSystem(q.get("account"));
    const { kind, user, i } = parse(q, (await params).index);
    await deleteAudio(ctx, kind, i, user);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
