import { NextResponse } from "next/server";
import { setActiveGreeting } from "@/lib/pbx/audio";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Which greeting an extension plays: { user, index } (0 = the standard "not available"). */
export async function PUT(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { user?: string; index?: number };
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const user = String(body.user ?? "");
    if (!/^\d{2,6}$/.test(user)) throw new PbxError("Which extension?");
    return NextResponse.json({ active: await setActiveGreeting(ctx, user, Number(body.index) || 0) });
  } catch (err) {
    return refuse(err);
  }
}
