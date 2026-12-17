import { NextResponse, type NextRequest } from "next/server";
import { audioUrl } from "@/lib/pbx/audio";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";
import { ringlogixAuthHeader } from "@/lib/ringlogix";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_HOST = /(^|\.)ringlogix\.com$/i;

/** Plays a greeting or hold-music file (?kind=&user=) through here: its own address opens without a login. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ index: string }> }) {
  try {
    const q = req.nextUrl.searchParams;
    const ctx = await requireSystem(q.get("account"));
    const kind = q.get("kind");
    if (kind !== "greeting" && kind !== "moh") throw new PbxError("Greetings or hold music?");
    const user = q.get("user") ?? "";
    if (user && !/^\d{2,6}$/.test(user)) throw new PbxError("Which extension?");
    const address = await audioUrl(ctx.domain, kind, Number((await params).index), user || undefined);
    if (!address) return NextResponse.json({ error: "That recording isn't there." }, { status: 404 });
    const target = new URL(address);
    if (target.protocol !== "https:" || !ALLOWED_HOST.test(target.hostname)) return NextResponse.json({ error: "That recording isn't hosted where it should be." }, { status: 502 });
    const range = req.headers.get("range");
    const upstream = await fetch(target, { headers: { Authorization: await ringlogixAuthHeader(), ...(range ? { Range: range } : {}) }, cache: "no-store" });
    if (!upstream.ok && upstream.status !== 206) return NextResponse.json({ error: `The phone system wouldn't hand over the recording (${upstream.status})` }, { status: 502 });
    const headers = new Headers({ "Content-Type": upstream.headers.get("content-type") || "audio/wav", "Cache-Control": "private, no-store" });
    for (const h of ["content-length", "content-range", "accept-ranges"]) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch (err) {
    return refuse(err);
  }
}
