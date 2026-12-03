import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { createQueue, listQueues, STRATEGIES } from "@/lib/pbx/queues";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Queues, ring groups and park spots (?account=). */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ queues: await listQueues(ctx.domain), strategies: STRATEGIES });
  } catch (err) {
    return refuse(err);
  }
}

/** A new queue: { queue, name, strategy } or a park spot: { queue, name, park: true }. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { queue?: string; name?: string; strategy?: string; park?: boolean };
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ queue: await createQueue(ctx, { queue: String(body.queue ?? ""), name: String(body.name ?? ""), strategy: body.strategy, park: Boolean(body.park) }) });
  } catch (err) {
    return refuse(err);
  }
}
