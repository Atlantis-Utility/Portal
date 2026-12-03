import { NextResponse } from "next/server";
import { getAttendant } from "@/lib/pbx/attendants";
import { refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One auto attendant: greeting and menu. */
export async function GET(req: Request, { params }: { params: Promise<{ user: string }> }) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { user } = await params;
    return NextResponse.json({ attendant: await getAttendant(ctx.domain, user) });
  } catch (err) {
    return refuse(err);
  }
}
