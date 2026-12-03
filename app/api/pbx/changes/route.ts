import { NextResponse } from "next/server";
import { listChanges } from "@/lib/pbx/changes";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { undoBlocker } from "@/lib/pbx/undo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The change log for one phone system (?account=), each saying whether it can be undone. */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { changes, missing } = await listChanges(ctx.accountId);
    return NextResponse.json({ missing, changes: changes.map((c) => ({ ...c, undoBlocker: c.undoneBy ? "Already undone." : undoBlocker(c) })) });
  } catch (err) {
    return refuse(err);
  }
}
