import { NextResponse } from "next/server";
import { setForwarding, type ForwardingInput } from "@/lib/pbx/forwarding";
import { refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sets one time frame's forwarding: { timeframe, dnd, ringOwn, ringAlso, always, busy, noAnswer, offline }. */
export async function PUT(req: Request, { params }: { params: Promise<{ user: string }> }) {
  try {
    const body = (await req.json().catch(() => ({}))) as ForwardingInput & { timeframe?: string };
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { user } = await params;
    const forwarding = await setForwarding(ctx, user, body.timeframe ?? "*", {
      dnd: Boolean(body.dnd),
      ringOwn: body.ringOwn !== false,
      ringAlso: Array.isArray(body.ringAlso) ? body.ringAlso : [],
      always: body.always ?? null,
      busy: body.busy ?? null,
      noAnswer: body.noAnswer ?? null,
      offline: body.offline ?? null,
    });
    return NextResponse.json({ forwarding });
  } catch (err) {
    return refuse(err);
  }
}
