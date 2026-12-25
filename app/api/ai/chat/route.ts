import { after, NextResponse } from "next/server";
import { chatId, finishTurn, saveChat } from "@/lib/ai/chats";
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
    const body = (await req.json().catch(() => ({}))) as { turns?: Turn[]; chat?: { id?: string; title?: string; messages?: unknown[]; outcomes?: unknown; pending_id?: string } };
    const turns = (Array.isArray(body.turns) ? body.turns : [])
      .filter((t) => (t?.role === "user" || t?.role === "assistant") && typeof t.content === "string")
      .map((t) => ({ role: t.role, content: t.content }));
    const where = req.headers.get("x-acting-as") ? "erp" : "portal";
    const reach = reachOf(req);
    // With a saved conversation the answer is worked out in the background
    // and saved into it, so closing the tab doesn't lose it: the panel (or
    // History, later) picks it up from the saved conversation.
    const c = body.chat;
    const pendingId = typeof c?.pending_id === "string" ? c.pending_id.slice(0, 40) : "";
    if (c?.id && pendingId) {
      const id = chatId(String(c.id));
      const saved = await saveChat(me, id, { title: c.title, messages: c.messages, outcomes: c.outcomes }).then(() => true, () => false);
      if (saved) {
        after(async () => {
          const reply = await chat(me, reach, turns, where)
            .then((r) => ({ text: r.reply, proposals: r.proposals, context: r.context || undefined }))
            .catch((e) => ({ text: e instanceof Error && e.message ? `Something went wrong: ${e.message}` : "Something went wrong. Try again.", error: true }));
          await finishTurn(me, id, pendingId, reply).catch((e) => console.error("[ai] couldn't save the answer:", e));
        });
        return NextResponse.json({ pending: true });
      }
    }
    return NextResponse.json(await chat(me, reach, turns, where));
  } catch (err) {
    return refuse(err);
  }
}
