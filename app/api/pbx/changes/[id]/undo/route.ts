import { NextResponse } from "next/server";
import { getChange, undoneBy } from "@/lib/pbx/changes";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";
import { undoChange } from "@/lib/pbx/undo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Undoes one change from the change log (?account=). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id < 1) throw new PbxError("Which change?");
    const change = await getChange(ctx.accountId, id);
    if (!change) throw new PbxError("That change isn't in this phone system's log.", 404);
    if (await undoneBy(ctx.accountId, id)) throw new PbxError("That change has been undone already.", 409);
    const message = await undoChange(ctx, change);
    return NextResponse.json({ ok: true, message });
  } catch (err) {
    return refuse(err);
  }
}
