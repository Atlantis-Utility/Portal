import { NextRequest, NextResponse } from "next/server";
import { getErrorMessage } from "@/lib/utils";
import { timingSafeEqual } from "node:crypto";
import { runDueWorkflows } from "@/lib/workflows/runner";
import { runDueSyncs } from "@/lib/integrations/engine";
import { runDueGoogleSyncs } from "@/lib/google-contacts";
import { runDueCallTasks } from "@/lib/call-tasks";
import { runDueReverts } from "@/lib/pbx/jobs";
import { runDueStarts } from "@/lib/pbx/assistant";
import { refreshDueSnapshots } from "@/lib/snapshots";
import { runDuePushTexts } from "@/lib/push-texts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Room for the Google Contacts writes (which stop themselves at 45s) and a
// scheduled phone-system change, which is checked three times ~20s apart.
export const maxDuration = 300;

/**
 * The timer's door. Called every minute by Supabase (pg_cron + pg_net, see
 * supabase/migration-workflows.sql) or by Vercel Cron, which sends the same
 * header on its own.
 *
 * Nobody signs in here, so the only thing that lets a caller in is
 * CRON_SECRET. Without one configured the route refuses everything rather
 * than running for anybody who finds it.
 */
// Trimmed on both sides: a value pasted into Vercel or Supabase Vault with a
// stray space or line break otherwise never matches, and every call is
// refused with nothing to say why.
const configuredSecret = () => (process.env.CRON_SECRET ?? "").trim();

function authorised(req: NextRequest): boolean {
  const secret = configuredSecret();
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: NextRequest) {
  if (!configuredSecret()) {
    return NextResponse.json({ error: "CRON_SECRET isn't set, so the timer is switched off." }, { status: 503 });
  }
  // A short secret is guessable; refuse to run on one, and say so rather
  // than answering every call with a bare "Not allowed".
  if (configuredSecret().length < 16) {
    return NextResponse.json({ error: "CRON_SECRET is too short (16 characters at least), so the timer is switched off." }, { status: 503 });
  }
  if (!authorised(req)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });

  try {
    const report = await runDueWorkflows();
    if (report.claimed > 0) {
      console.log(
        `[workflows] ran ${report.claimed} (${report.live ? "LIVE" : "test mode"}): ` +
        report.results.map((r) => `${r.name || r.id}=${r.outcome}`).join(", "),
      );
    }
    // Temporary phone-system changes whose revert time has come (a holiday
    // closure ending): undone, checked three times, the result notified.
    // Approved phone-system changes whose start time has come.
    let starts: Awaited<ReturnType<typeof runDueStarts>> = [];
    try {
      starts = await runDueStarts();
      for (const r of starts) console.log(`[pbx-jobs] start job ${r.job}: ${r.ok ? "done" : "failed"} (${r.message})`);
    } catch (err) {
      console.error("[pbx-jobs] start run failed:", getErrorMessage(err, "unknown"));
    }
    let reverts: Awaited<ReturnType<typeof runDueReverts>> = [];
    try {
      reverts = await runDueReverts();
      for (const r of reverts) console.log(`[pbx-jobs] ${r.account} job ${r.job}: ${r.outcome}${r.detail ? ` (${r.detail})` : ""}`);
    } catch (err) {
      console.error("[pbx-jobs] revert run failed:", getErrorMessage(err, "unknown"));
    }
    // Same minute, same timer: integrations whose sync interval has come
    // round. A failing sync is recorded against that integration and never
    // stops the scheduled texts above from having run.
    let syncs: Awaited<ReturnType<typeof runDueSyncs>> = [];
    try {
      syncs = await runDueSyncs();
    } catch (err) {
      console.error("[integrations] sync run failed:", getErrorMessage(err, "unknown"));
    }
    // And everyone's Google Contacts, each on its own clock.
    let google: Awaited<ReturnType<typeof runDueGoogleSyncs>> = [];
    try {
      google = await runDueGoogleSyncs();
    } catch (err) {
      console.error("[google-contacts] sync run failed:", getErrorMessage(err, "unknown"));
    }
    // And calls whose transcripts are ready: Claude files a task for
    // anything a call left to do. Its own budget, after everything else.
    let callTasks: Awaited<ReturnType<typeof runDueCallTasks>> = [];
    try {
      callTasks = await runDueCallTasks();
      for (const r of callTasks) if (r.outcome !== "skipped") console.log(`[call-tasks] ${r.account} ${r.cdr}: ${r.outcome}${r.detail ? ` (${r.detail})` : ""}`);
    } catch (err) {
      console.error("[call-tasks] run failed:", getErrorMessage(err, "unknown"));
    }
    // Saved voicemail copies for the assistant, so it answers without reading every mailbox.
    let snapshots: Awaited<ReturnType<typeof refreshDueSnapshots>> = [];
    try {
      snapshots = await refreshDueSnapshots();
    } catch (err) {
      console.error("[snapshots] refresh failed:", getErrorMessage(err, "unknown"));
    }
    // "New text" notifications to the portal app on people's phones.
    let push: Awaited<ReturnType<typeof runDuePushTexts>> = [];
    try {
      push = await runDuePushTexts();
    } catch (err) {
      console.error("[push-texts] run failed:", getErrorMessage(err, "unknown"));
    }
    return NextResponse.json({ ...report, starts, reverts, syncs, google, callTasks, snapshots, push });
  } catch (err) {
    const message = getErrorMessage(err, "Run failed");
    console.error("[workflows] run failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
