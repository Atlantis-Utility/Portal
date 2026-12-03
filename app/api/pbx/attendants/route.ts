import { NextResponse } from "next/server";
import { createAttendant, listAttendants, type KeyInput } from "@/lib/pbx/attendants";
import { refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The phone system's auto attendants (?account=). */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ attendants: await listAttendants(ctx.domain) });
  } catch (err) {
    return refuse(err);
  }
}

/** A new menu: { user, name, keys? }. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { user?: string; name?: string; keys?: KeyInput[] };
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ attendant: await createAttendant(ctx, { user: String(body.user ?? ""), name: String(body.name ?? ""), keys: Array.isArray(body.keys) ? body.keys : [] }) });
  } catch (err) {
    return refuse(err);
  }
}
