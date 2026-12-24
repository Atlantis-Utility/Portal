import { NextResponse } from "next/server";
import { aiEnabled, listJobs, planJob } from "@/lib/pbx/assistant";
import { refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Reading the whole phone system and planning takes a minute or two.
export const maxDuration = 300;

/** The assistant's jobs for one phone system (?account=). */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ ...(await listJobs(ctx.accountId)), ai: aiEnabled() });
  } catch (err) {
    return refuse(err);
  }
}

/** Plans a change from a request in words; nothing is changed until it's approved. */
export async function POST(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const body = (await req.json().catch(() => ({}))) as { request?: string };
    const id = await planJob(ctx, String(body.request ?? ""));
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return refuse(err);
  }
}
