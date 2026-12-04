import { NextResponse } from "next/server";
import { loadCalls } from "@/lib/inbox";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { listUsers } from "@/lib/pbx/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Most calls one read returns; the page says when a window was cut short. */
const LIMIT = 2000;

/** A phone system's call history: ?days=1-31 (default 7), newest first, with extension names. */
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const ctx = await requireSystem(q.get("account"));
    const days = Math.max(1, Math.min(31, Math.round(Number(q.get("days")) || 7)));
    const [calls, users] = await Promise.all([loadCalls(ctx.domain, days, LIMIT), listUsers(ctx.domain).catch(() => [])]);
    return NextResponse.json({
      calls,
      days,
      truncated: calls.length >= LIMIT,
      names: Object.fromEntries(users.map((u) => [u.user, u.name])),
    });
  } catch (err) {
    return refuse(err);
  }
}
