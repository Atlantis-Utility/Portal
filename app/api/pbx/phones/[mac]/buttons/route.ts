import { NextResponse } from "next/server";
import { getButtons, saveButtons, type ButtonInput } from "@/lib/pbx/buttons";
import { refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mac: string }> };
const account = (req: Request) => new URL(req.url).searchParams.get("account");

/** A desk phone's buttons. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const ctx = await requireSystem(account(req));
    const { mac } = await params;
    return NextResponse.json(await getButtons(ctx.domain, mac));
  } catch (err) {
    return refuse(err);
  }
}

/** { model, buttons: [{ feature, target, label }] } in key order. */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { model?: string; buttons?: ButtonInput[] };
    const ctx = await requireSystem(account(req));
    const { mac } = await params;
    return NextResponse.json({ buttons: await saveButtons(ctx, mac, String(body.model ?? ""), Array.isArray(body.buttons) ? body.buttons : []) });
  } catch (err) {
    return refuse(err);
  }
}
