import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { listUsers, ROLES } from "@/lib/pbx/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Every extension on a phone system (?account=), each saying what it is. */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ account: { id: ctx.accountId, name: ctx.accountName }, users: await listUsers(ctx.domain), roles: ROLES });
  } catch (err) {
    return refuse(err);
  }
}
