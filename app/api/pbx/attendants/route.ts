import { NextResponse } from "next/server";
import { listAttendants } from "@/lib/pbx/attendants";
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
