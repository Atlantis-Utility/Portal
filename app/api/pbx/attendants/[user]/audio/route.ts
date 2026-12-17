import { NextResponse, type NextRequest } from "next/server";
import { greetingUrl } from "@/lib/pbx/attendants";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { ringlogixAuthHeader } from "@/lib/ringlogix";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_HOST = /(^|\.)ringlogix\.com$/i;

/**
 * An auto attendant's greeting, streamed through here: its address is a
 * signed link that plays without a login, so it never reaches the browser.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ user: string }> }) {
  try {
    const ctx = await requireSystem(req.nextUrl.searchParams.get("account"));
    const { user } = await params;
    const address = await greetingUrl(ctx.domain, user);
    if (!address) return NextResponse.json({ error: "This menu has no recorded greeting." }, { status: 404 });
    const target = new URL(address);
    if (target.protocol !== "https:" || !ALLOWED_HOST.test(target.hostname)) return NextResponse.json({ error: "That greeting isn't hosted where it should be." }, { status: 502 });
    const range = req.headers.get("range");
    const upstream = await fetch(target, { headers: { Authorization: await ringlogixAuthHeader(), ...(range ? { Range: range } : {}) }, cache: "no-store" });
    if (!upstream.ok && upstream.status !== 206) return NextResponse.json({ error: `The phone system wouldn't hand over the greeting (${upstream.status})` }, { status: 502 });
    const headers = new Headers({ "Content-Type": upstream.headers.get("content-type") || "audio/wav", "Cache-Control": "private, max-age=600" });
    for (const h of ["content-length", "content-range", "accept-ranges"]) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers });
  } catch (err) {
    return refuse(err);
  }
}
