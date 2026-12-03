import { NextResponse } from "next/server";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";
import { deleteQueue, getQueue, updateQueue, type QueuePatch } from "@/lib/pbx/queues";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ queue: string }> };
const account = (req: Request) => new URL(req.url).searchParams.get("account");

/** One queue and its agents. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const ctx = await requireSystem(account(req));
    const { queue } = await params;
    return NextResponse.json(await getQueue(ctx.domain, queue));
  } catch (err) {
    return refuse(err);
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as QueuePatch;
    const ctx = await requireSystem(account(req));
    const { queue } = await params;
    return NextResponse.json({ queue: await updateQueue(ctx, queue, body) });
  } catch (err) {
    return refuse(err);
  }
}

/** Deletes the queue and its extension. The body repeats the number, as typed confirmation. */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { confirm?: string };
    const ctx = await requireSystem(account(req));
    const { queue } = await params;
    if (String(body.confirm ?? "") !== queue) throw new PbxError(`Type ${queue} to confirm.`);
    await deleteQueue(ctx, queue);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
