import { NextResponse } from "next/server";
import { assistantOn } from "@/lib/ai/assistant";
import { ChatError, chatId, deleteChat, getChat, saveChat } from "@/lib/ai/chats";
import { currentCaller } from "@/lib/tenancy";
import { refuse } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function fail(err: unknown) {
  if (err instanceof ChatError) return NextResponse.json({ error: err.message }, { status: err.status });
  return refuse(err);
}

/** One saved conversation: open it, save it (create or replace), or delete it. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const me = await currentCaller();
    return NextResponse.json(await getChat(me, chatId((await params).id)));
  } catch (err) { return fail(err); }
}

export async function PUT(req: Request, { params }: Ctx) {
  try {
    const me = await currentCaller();
    if (!(await assistantOn(me.account.id))) return NextResponse.json({ error: "The assistant is turned off." }, { status: 409 });
    await saveChat(me, chatId((await params).id), (await req.json().catch(() => ({}))) as Record<string, unknown>);
    return NextResponse.json({ ok: true });
  } catch (err) { return fail(err); }
}

export async function DELETE(_req: Request, { params }: Ctx) {
  try {
    const me = await currentCaller();
    await deleteChat(me, chatId((await params).id));
    return NextResponse.json({ ok: true });
  } catch (err) { return fail(err); }
}
