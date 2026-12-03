import { NextResponse } from "next/server";
import { activeGreeting, addAudio, listAudio, listVoices, type AudioInput, type AudioKind } from "@/lib/pbx/audio";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";
import { listUsers } from "@/lib/pbx/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function kindOf(v: unknown): AudioKind {
  if (v === "greeting" || v === "moh") return v;
  throw new PbxError("Greetings or hold music?");
}
const userOf = (v: unknown) => {
  const u = String(v ?? "").trim();
  if (u && !/^\d{2,6}$/.test(u)) throw new PbxError("Which extension?");
  return u || undefined;
};

/** ?kind=greeting&user=102 or ?kind=moh[&user=]: the recordings, the voices, and (greetings) which one plays. */
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const ctx = await requireSystem(q.get("account"));
    const kind = kindOf(q.get("kind"));
    const user = userOf(q.get("user"));
    // Voices are asked as any person on the domain.
    const anyone = user ?? (await listUsers(ctx.domain)).find((u) => u.kind === "person")?.user;
    const [files, voices, active] = await Promise.all([
      kind === "greeting" && !user ? Promise.resolve([]) : listAudio(ctx.domain, kind, user),
      anyone ? listVoices(ctx.domain, anyone).catch(() => []) : Promise.resolve([]),
      kind === "greeting" && user ? activeGreeting(ctx.domain, user) : Promise.resolve(null),
    ]);
    return NextResponse.json({ files, voices, active });
  } catch (err) {
    return refuse(err);
  }
}

/** A new recording: { kind, user?, script, voice? } (text to speech) or { kind, user?, script, file: { base64, type } }. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as AudioInput & { kind?: string; user?: string };
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const file = await addAudio(ctx, kindOf(body.kind), { script: String(body.script ?? ""), voice: body.voice, file: body.file }, userOf(body.user));
    return NextResponse.json({ file });
  } catch (err) {
    return refuse(err);
  }
}
