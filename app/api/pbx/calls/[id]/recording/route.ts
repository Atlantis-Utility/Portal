import { NextResponse, type NextRequest } from "next/server";
import { recordingUrl } from "@/lib/call-intel";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { ringlogixAuthHeader } from "@/lib/ringlogix";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_HOST = /(^|\.)ringlogix\.com$/i;

/**
 * A call's recording on any customer's phone system, for Atlantis staff in
 * Call history. Like /api/calls/[id]/recording: the signed address (which
 * opens without a login) is looked up and host-checked here and never
 * reaches the browser; Range passes through so the player can seek.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { id } = await params;
    if (!/^[0-9a-f]{20,64}$/i.test(id)) return NextResponse.json({ error: "Which call?" }, { status: 400 });
    const address = await recordingUrl(ctx.domain, id);
    if (!address) return NextResponse.json({ error: "There's no recording of that call." }, { status: 404 });
    let target: URL;
    try {
      target = new URL(address);
    } catch {
      return NextResponse.json({ error: "That recording's address isn't usable." }, { status: 502 });
    }
    if (target.protocol !== "https:" || !ALLOWED_HOST.test(target.hostname)) {
      return NextResponse.json({ error: "That recording isn't hosted where it should be." }, { status: 502 });
    }
    const range = req.headers.get("range");
    const upstream = await fetch(target, {
      headers: { Authorization: await ringlogixAuthHeader(), ...(range ? { Range: range } : {}) },
      cache: "no-store",
    });
    if (!upstream.ok && upstream.status !== 206) {
      return NextResponse.json({ error: `The phone system wouldn't hand over the recording (${upstream.status})` }, { status: 502 });
    }
    const headers = new Headers({
      "Content-Type": upstream.headers.get("content-type") || "audio/wav",
      "Cache-Control": "private, max-age=3600",
      "Content-Disposition": `inline; filename="call-${id.slice(0, 12)}.wav"`,
    });
    for (const h of ["content-length", "content-range", "accept-ranges"]) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch (err) {
    return refuse(err);
  }
}
