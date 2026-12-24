import { NextResponse } from "next/server";
import { act, type ActKind } from "@/lib/ai/act";
import { currentCaller } from "@/lib/tenancy";
import { assistantOn } from "@/lib/ai/assistant";
import { refuse } from "@/lib/pbx/guard";
import { reachOf } from "../route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A phone-system plan reads the whole system and thinks it through.
export const maxDuration = 300;

const KINDS: ActKind[] = ["task", "task_update", "meeting", "text", "contact", "phone_change", "phone_approve", "phone_discard", "phone_revise"];

/** "Do it" on one of the assistant's proposals, as the person pressing it. */
export async function POST(req: Request) {
  try {
    const me = await currentCaller();
    if (!(await assistantOn(me.account.id))) return NextResponse.json({ error: "The assistant is turned off. An administrator can turn it on in Settings." }, { status: 409 });
    const body = (await req.json().catch(() => ({}))) as { kind?: string; input?: Record<string, unknown> };
    const kind = body.kind as ActKind;
    if (!KINDS.includes(kind)) return NextResponse.json({ error: "Unknown action." }, { status: 400 });
    return NextResponse.json(await act(me, reachOf(req), kind, body.input ?? {}));
  } catch (err) {
    return refuse(err);
  }
}
