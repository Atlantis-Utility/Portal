import { NextResponse } from "next/server";
import { assistantOn, chat, type Turn } from "@/lib/ai/assistant";
import { currentCaller } from "@/lib/tenancy";
import { refuse } from "@/lib/pbx/guard";
import { reachOf } from "../route-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A question can take several lookups (each a round trip to the phone system).
export const maxDuration = 300;

/** Whether the assistant is on, and what this person can ask it for. */
export async function GET() {
  try {
    const me = await currentCaller();
    return NextResponse.json({ enabled: await assistantOn(me.account.id), name: me.name, staff: me.isAdmin && me.home.isHome && me.account.isHome });
  } catch (err) {
    return refuse(err);
  }
}

/** One turn of the conversation: the history in, a reply and any proposals out. */
export async function POST(req: Request) {
  try {
    const me = await currentCaller();
    if (!(await assistantOn(me.account.id))) return NextResponse.json({ error: "The assistant is turned off. An administrator can turn it on in Settings." }, { status: 409 });
    const body = (await req.json().catch(() => ({}))) as { turns?: Turn[] };
    const turns = (Array.isArray(body.turns) ? body.turns : [])
      .filter((t) => (t?.role === "user" || t?.role === "assistant") && typeof t.content === "string")
      .map((t) => ({ role: t.role, content: t.content }));
    const where = req.headers.get("x-acting-as") ? "erp" : "portal";
    return NextResponse.json(await chat(me, reachOf(req), turns, where));
  } catch (err) {
    return refuse(err);
  }
}
