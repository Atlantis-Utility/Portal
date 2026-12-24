import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { recordEvent } from "@/lib/portal-events";
import { sendEmail } from "@/lib/email/resend";
import { getErrorMessage } from "@/lib/utils";
import { menuGreeting } from "./attendants";
import { listAudio } from "./audio";
import { getChange, undoneBy, type Change } from "./changes";
import type { SystemCtx } from "./guard";
import { undoChange } from "./undo";
import { core, readOne } from "./write";
import { askedText } from "./request-text";

/**
 * Temporary phone-system changes put back on time (pbx_jobs.revert_by).
 *
 * A job records the change-log ids it made (a holiday closure, say). Once its
 * revert time has passed, the every-minute timer undoes those changes newest
 * first through the same Undo as the change log (which refuses if someone
 * changed the thing again since), then reads everything back three times
 * against what was there before the job. The outcome is written on the job
 * and posted as a portal notification; a failure is never retried silently,
 * the job is marked failed and a person looks at it.
 */

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const enc = encodeURIComponent;
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Raw).sort(([a], [b]) => a.localeCompare(b))) : x));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const ROUNDS = 3;
const ROUND_GAP_MS = 6000;
const AUTOMATIC = "Automatic revert";
/** Who hears about every automatic revert, success or failure (PBX_JOB_NOTIFY overrides, comma-separated). */
const NOTIFY = (process.env.PBX_JOB_NOTIFY || "yash.h@atlantisutility.com,bs@atlantisutility.com").split(",").map((x) => x.trim()).filter(Boolean);
const esc = (v: string) => v.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

export type JobPhase = "changed" | "change_failed" | "reverted" | "revert_failed";

/** The email for every phase of a job: what was asked, what was done, how calls flow, the checks. */
export function jobEmail(o: {
  phase: JobPhase; account: string; title: string; job: number; failure?: string;
  request?: string; flowBefore?: string; flowDuring?: string; steps?: string[];
  /** Done, undone or put back, one line each. */
  lines?: string[]; rounds?: Raw[]; revertBy?: string;
}): { subject: string; html: string } {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
  const ok = o.phase === "changed" || o.phase === "reverted";
  const pac = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" });
  const head = {
    changed: `${o.account}: phone system change made`,
    change_failed: `${o.account}: phone system change NOT made`,
    reverted: `${o.account}: phone system put back as planned`,
    revert_failed: `ACTION NEEDED: ${o.account} phone system was NOT put back`,
  }[o.phase];
  const intro = {
    changed: `The change was made and read back ${o.rounds?.length ?? 0} times; nothing else on the phone system moved.${o.revertBy ? ` It will be put back automatically on ${pac(o.revertBy)} Pacific, and you'll get another email then.` : ""}`,
    change_failed: `The change didn't go through cleanly, so everything it had changed was put back straight away. Callers get the normal setup.`,
    reverted: `The temporary changes were undone and the settings were read back ${o.rounds?.length ?? 0} times against what was there before.`,
    revert_failed: `Nothing was retried. Open Phone system → Change log for ${o.account} and undo the changes by hand, then call the main number to check.`,
  }[o.phase];
  const colour = ok ? "#15803d" : "#be123c";
  const para = (t: string) => esc(t).replace(/\n+/g, "<br>");
  const list = (xs: string[], ordered = false) => `<${ordered ? "ol" : "ul"} style="padding-left:18px;margin:0">${xs.map((x) => `<li style="margin:2px 0">${esc(x)}</li>`).join("")}</${ordered ? "ol" : "ul"}>`;
  const section = (label: string, body: string) => (body ? `<p style="font-size:13px;color:#7a716a;margin:16px 0 4px">${label}</p><div style="font-size:14px;color:#3a332e;line-height:1.5">${body}</div>` : "");
  const during = o.phase === "reverted" || o.phase === "revert_failed";
  const checks = (o.rounds ?? []).map((r) => `Check ${s(r.round)} at ${new Date(s(r.at)).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles" })}: ${r.ok ? "as expected" : "NOT as expected"}`);
  const html = `<div style="font-family:Manrope,Segoe UI,Arial,sans-serif;background:#faf8f5;padding:24px">
<div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #ece7e1;border-radius:14px;overflow:hidden">
<div style="height:4px;background:#df3700"></div>
<div style="padding:22px 24px">
<div style="font-size:12px;color:#7a716a;text-transform:uppercase;letter-spacing:.06em">Atlantis Portal · Phone system</div>
<h1 style="font-size:19px;margin:8px 0 4px;color:${colour}">${esc(head)}</h1>
<p style="margin:0 0 14px;color:#3a332e;font-size:14px">${esc(o.title)}</p>
${o.failure ? `<p style="font-size:14px;color:#3a332e"><b>What went wrong:</b> ${esc(o.failure)}</p>` : ""}
<p style="font-size:14px;color:#3a332e">${esc(intro)}</p>
${section("What was asked", o.request ? para(o.request) : "")}
${section("The plan", o.steps?.length ? list(o.steps, true) : "")}
${section(during ? "How calls went during the change" : "How calls went before", during ? (o.flowDuring ? para(o.flowDuring) : "") : o.flowBefore ? para(o.flowBefore) : "")}
${section(during ? (ok ? "How calls go again now" : "How calls should go once it's put back") : ok ? "How calls go now" : "How calls would have gone", during ? (o.flowBefore ? para(o.flowBefore) : "") : o.flowDuring ? para(o.flowDuring) : "")}
${section(o.phase === "change_failed" ? "Put back" : during ? "Undone" : "Done", o.lines?.length ? list(o.lines) : "")}
${section("Checks", checks.length ? list(checks) : "")}
${site ? `<p style="margin:18px 0 0"><a href="${esc(site)}/phone-system/assistant" style="display:inline-block;background:#df3700;color:#fff;text-decoration:none;padding:9px 16px;border-radius:9px;font-size:14px">Open the assistant</a></p>` : ""}
<p style="font-size:12px;color:#9a918a;margin:18px 0 0">Job #${o.job}</p>
</div></div></div>`;
  return { subject: head, html };
}

/** A portal notification plus the email to NOTIFY; neither may fail the job. */
export async function notifyJob(o: { accountId: string; kind: "phone.changed" | "phone.change_failed" | "phone.reverted" | "phone.revert_failed"; title: string; detail: string; email: { subject: string; html: string }; meta: Record<string, unknown> }) {
  try { await sendEmail({ to: NOTIFY, ...o.email }); } catch (err) { console.error("[pbx-jobs] email failed:", getErrorMessage(err, "unknown")); }
  await recordEvent({ accountId: o.accountId, kind: o.kind, title: o.title, detail: o.detail, actor: { name: "Phone-system assistant" }, href: "/phone-system/assistant", meta: o.meta });
}

export interface RevertResult { job: number; account: string; outcome: "reverted" | "failed" | "skipped"; detail?: string }

/** Whether what's there now is what the change found before it ran. null = can't be read back here (the undo's own read-back covered it). */
async function restored(ctx: SystemCtx, c: Change): Promise<boolean | null> {
  const before = obj(c.before);
  if (!before) return null;
  const d = enc(ctx.domain);
  switch (c.resource) {
    case "schedule":
    case "timeframe": {
      if (c.action !== "update") return null;
      const r = await core("GET", `/domains/${d}/timeframes`);
      const list = Array.isArray(r.data) ? (r.data as Raw[]) : [];
      const now = list.find((t) => s(t["timeframe-id"]) === s(before["timeframe-id"])) ?? list.find((t) => s(t["timeframe-name"]) === s(before["timeframe-name"]));
      if (!now) return false;
      // Hours live as timeframe-weekly-<day>-start-time-<n> / -end-time-<n> on each entry; empties don't count.
      const days = (x: Raw) => (Array.isArray(x["timeframe-days-of-week-array"]) ? (x["timeframe-days-of-week-array"] as Raw[]) : [])
        .flatMap((e) => Object.entries(e).filter(([k, v]) => /^timeframe-weekly-[a-z]+-(start|end)-time-\d+$/.test(k) && s(v) !== "").map(([k, v]) => `${k}=${s(v)}`))
        .sort();
      const pick = (a: unknown, keys: RegExp) => (Array.isArray(a) ? (a as Raw[]) : []).map((e) => Object.entries(e).filter(([k]) => keys.test(k)).map(([k, v]) => `${k}=${s(v)}`).sort().join("|")).sort();
      const dates = (x: Raw) => canon([pick(x["timeframe-specific-dates-array"], /^timeframe-specific-dates-(begin|end)-(date|time)$/), pick(x["timeframe-holiday-array"], /^timeframe-holiday-(name|begin-date)$/)]);
      return canon(days(now)) === canon(days(before)) && dates(now) === dates(before);
    }
    case "menugreeting": {
      if (c.action !== "update") return null;
      const { file } = await menuGreeting(ctx.domain, c.key.split(":")[0]);
      return Boolean(file) && file!.script === s(before.script) && s(file!.voice) === s(before.voice);
    }
    case "greeting": {
      if (c.action !== "update") return null;
      const [user, index] = c.key.split(":");
      const now = (await listAudio(ctx.domain, "greeting", user)).find((g) => String(g.index) === index);
      return Boolean(now) && now!.script === s(before.script) && s(now!.voice) === s(before.voice);
    }
    case "phonenumber": {
      const now = await readOne("phonenumber", `/domains/${d}/phonenumbers/${enc(c.key)}`);
      if (!now) return false;
      return ["enabled", "dial-rule-application", "dial-rule-translation-destination-user"].every((k) => s(now[k]) === s(before[k]));
    }
    default:
      return null;
  }
}

export async function revertJob(job: Raw): Promise<RevertResult> {
  const db = createServiceRoleClient();
  const id = Number(job.id);
  const accountId = s(job.account_id);
  const { data: acct } = await db.from("accounts").select("id, name, domain").eq("id", accountId).maybeSingle();
  const account = s(acct?.name) || accountId;
  if (!acct?.domain) return { job: id, account, outcome: "skipped", detail: "no phone system" };
  const ctx: SystemCtx = { accountId, accountName: s(acct.name), domain: s(acct.domain), by: AUTOMATIC };

  // Claim it: only the run that moves updated_at on gets to go ahead.
  const stamp = new Date().toISOString();
  const { data: claimed } = await db.from("pbx_jobs").update({ updated_at: stamp }).eq("id", id).eq("status", "done").is("reverted_at", null).eq("updated_at", s(job.updated_at)).select("id");
  if (!claimed?.length) return { job: id, account, outcome: "skipped", detail: "another run has it" };

  const ids = ((job.change_ids as unknown[]) ?? []).map(Number).filter(Boolean).sort((a, b) => b - a);
  const changes: Change[] = [];
  const done: string[] = [];
  let failure = "";
  try {
    for (const cid of ids) {
      const c = await getChange(accountId, cid);
      if (!c) throw new Error(`Change #${cid} isn't in the change log.`);
      changes.push(c);
      if (await undoneBy(accountId, cid)) { done.push(`#${cid} was undone already`); continue; }
      done.push(`#${cid}: ${await undoChange(ctx, c)}`);
    }
  } catch (err) {
    failure = getErrorMessage(err, "The undo was refused.");
  }

  const rounds: Raw[] = [];
  if (!failure) {
    for (let r = 1; r <= ROUNDS; r++) {
      if (r > 1) await sleep(ROUND_GAP_MS);
      const checks = await Promise.all(changes.map(async (c) => ({ change: c.id, restored: await restored(ctx, c).catch(() => false) })));
      rounds.push({ round: r, at: new Date().toISOString(), checks, ok: checks.every((x) => x.restored !== false) });
    }
    if (!rounds.every((x) => x.ok)) failure = "The read-back after the undo doesn't match what was there before.";
  }

  const verification = [...((job.verification as unknown[]) ?? []), { kind: "automatic revert", at: new Date().toISOString(), undone: done, rounds, ok: !failure, ...(failure ? { error: failure } : {}) }];
  await db.from("pbx_jobs").update({
    status: failure ? "failed" : "reverted",
    reverted_at: failure ? null : new Date().toISOString(),
    verification,
    notes: [s(job.notes), failure ? `Automatic revert failed ${new Date().toISOString()}: ${failure}` : `Reverted automatically ${new Date().toISOString()}.`].filter(Boolean).join("\n"),
    updated_at: new Date().toISOString(),
  }).eq("id", id);

  await notifyJob({
    accountId,
    kind: failure ? "phone.revert_failed" : "phone.reverted",
    title: failure ? `Couldn't put back "${s(job.title)}"` : `Put back "${s(job.title)}"`,
    detail: failure ? `${failure} Check Phone system → Change log for ${ctx.accountName}.` : `The phone system is back as it was before, checked ${ROUNDS} times.`,
    email: jobEmail({
      phase: failure ? "revert_failed" : "reverted", account: ctx.accountName, title: s(job.title), job: id, failure,
      request: askedText(s(job.request)), flowBefore: s(job.flow_before), flowDuring: s(job.flow_after),
      steps: Array.isArray(job.plan) ? (job.plan as unknown[]).map((p) => s(obj(p)?.what ?? obj(p)?.summary ?? (typeof p === "string" ? p : ""))).filter(Boolean) : [],
      lines: done, rounds,
    }),
    meta: { job: id, changes: ids },
  });
  return { job: id, account, outcome: failure ? "failed" : "reverted", ...(failure ? { detail: failure } : {}) };
}

/** Run from the every-minute timer: at most one due job per minute. */
export async function runDueReverts(): Promise<RevertResult[]> {
  const { data, error } = await createServiceRoleClient()
    .from("pbx_jobs")
    .select("id, account_id, title, request, plan, flow_before, flow_after, change_ids, verification, notes, updated_at")
    .eq("status", "done")
    .is("reverted_at", null)
    .not("revert_by", "is", null)
    .lte("revert_by", new Date().toISOString())
    .order("revert_by")
    .limit(1);
  if (error) {
    // Table not there yet (migration-pbx-jobs.sql): nothing to do.
    if (/pbx_jobs/.test(error.message)) return [];
    throw error;
  }
  const out: RevertResult[] = [];
  for (const job of data ?? []) out.push(await revertJob(job as Raw));
  return out;
}
