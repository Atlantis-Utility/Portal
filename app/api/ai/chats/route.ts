import { NextResponse } from "next/server";
import { assistantOn } from "@/lib/ai/assistant";
import { ChatError, listChats } from "@/lib/ai/chats";
import { currentCaller } from "@/lib/tenancy";
import { refuse } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The signed-in person's saved conversations with the assistant. */
export async function GET() {
  try {
    const me = await currentCaller();
    if (!(await assistantOn(me.account.id))) return NextResponse.json({ chats: [], missing: false });
    return NextResponse.json(await listChats(me));
  } catch (err) {
    if (err instanceof ChatError) return NextResponse.json({ error: err.message }, { status: err.status });
    return refuse(err);
  }
}
