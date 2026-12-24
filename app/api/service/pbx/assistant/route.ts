import { NextResponse } from "next/server";
import { aiEnabled, listJobs, planJob } from "@/lib/pbx/assistant";
import { refuse } from "@/lib/pbx/guard";
import { serviceSystem } from "@/lib/pbx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** The ERP's view of /api/pbx/assistant: same jobs, same rules, acting for x-acting-as. */
export async function GET(req: Request) {
  try {
    const ctx = await serviceSystem(req, new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ ...(await listJobs(ctx.accountId)), ai: aiEnabled() });
  } catch (err) {
    return refuse(err);
  }
}

export async function POST(req: Request) {
  try {
    const ctx = await serviceSystem(req, new URL(req.url).searchParams.get("account"));
    const body = (await req.json().catch(() => ({}))) as { request?: string };
    return NextResponse.json({ ok: true, id: await planJob(ctx, String(body.request ?? "")) });
  } catch (err) {
    return refuse(err);
  }
}
