import { NextResponse } from "next/server";
import { listChanges } from "@/lib/pbx/changes";
import { refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The change log for one phone system (?account=). */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json(await listChanges(ctx.accountId));
  } catch (err) {
    return refuse(err);
  }
}
