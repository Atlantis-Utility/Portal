import { NextResponse } from "next/server";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";
import { addAgent, removeAgent, updateAgent } from "@/lib/pbx/queues";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ queue: string }> };
const account = (req: Request) => new URL(req.url).searchParams.get("account");

/** Adds an agent: { user } (every device on an extension) or { device } (just that one). */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { user?: string; device?: string };
    const ctx = await requireSystem(account(req));
    const { queue } = await params;
    return NextResponse.json({ agent: await addAgent(ctx, queue, { user: body.user ? String(body.user) : undefined, device: body.device ? String(body.device) : undefined }) });
  } catch (err) {
    return refuse(err);
  }
}

/** { id, loggedIn?, order?, wrapUp?, maxCalls? } */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { id?: string; loggedIn?: boolean; order?: number; wrapUp?: number; maxCalls?: number };
    const ctx = await requireSystem(account(req));
    const { queue } = await params;
    if (!body.id) throw new PbxError("Which agent?");
    const { id, ...patch } = body;
    return NextResponse.json({ agent: await updateAgent(ctx, queue, String(id), patch) });
  } catch (err) {
    return refuse(err);
  }
}

/** { id } */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { id?: string };
    const ctx = await requireSystem(account(req));
    const { queue } = await params;
    if (!body.id) throw new PbxError("Which agent?");
    await removeAgent(ctx, queue, String(body.id));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
