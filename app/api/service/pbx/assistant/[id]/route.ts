import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { approveJob, discardJob, revisePlan } from "@/lib/pbx/assistant";
import { revertJob } from "@/lib/pbx/jobs";
import { PbxError, refuse } from "@/lib/pbx/guard";
import { serviceSystem } from "@/lib/pbx/service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Making a change is checked three times ~20 s apart.
export const maxDuration = 300;

/**
 * The ERP's view of /api/pbx/assistant/[id], acting for x-acting-as.
 * One job (?account=): { action: "approve" } makes it (or schedules it for its
 * start time), "discard" drops a plan, "revert" puts a made change back now.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const ctx = await serviceSystem(req, new URL(req.url).searchParams.get("account"));
    const id = Number((await params).id);
    if (!Number.isInteger(id) || id < 1) throw new PbxError("Which job?");
    const { action, answer } = (await req.json().catch(() => ({}))) as { action?: string; answer?: string };
    if (action === "approve") return NextResponse.json(await approveJob(ctx, id));
    if (action === "revise") {
      const text = String(answer ?? "").trim();
      if (!text) throw new PbxError("Say what to change, or answer the questions.");
      return NextResponse.json({ ok: true, id: await revisePlan(ctx, id, text.slice(0, 4000)) });
    }
    if (action === "discard") { await discardJob(ctx, id); return NextResponse.json({ ok: true }); }
    if (action === "revert") {
      const { data: job } = await createServiceRoleClient().from("pbx_jobs")
        .select("id, account_id, title, request, plan, flow_before, flow_after, change_ids, verification, notes, updated_at, status, reverted_at, ai, requested_by, approved_by")
        .eq("id", id).eq("account_id", ctx.accountId).maybeSingle();
      if (!job) throw new PbxError("That job isn't there any more.", 404);
      if (job.status !== "done" || job.reverted_at) throw new PbxError("Only a change that's in place can be put back.", 409);
      const r = await revertJob(job);
      return NextResponse.json({ ok: r.outcome === "reverted", message: r.outcome === "reverted" ? "Put back and checked 3 times." : r.detail ?? "It couldn't be put back." });
    }
    throw new PbxError("Approve, revise, discard or revert?");
  } catch (err) {
    return refuse(err);
  }
}
