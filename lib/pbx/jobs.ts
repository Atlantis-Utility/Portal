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
import { changedLabels, flowPaths, type FlowPath } from "./flow";
import { EMAIL, emailSection, emailShell } from "@/lib/email/theme";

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

/** The email for every phase of a job, in the portal's email look: status, the facts, what changed, the call flow drawn out, the checks. */
export function jobEmail(o: {
  phase: JobPhase; account: string; title: string; job: number; failure?: string;
  request?: string; flowBefore?: string; flowDuring?: string; steps?: string[];
  /** Done, undone or put back, one line each. */
  lines?: string[]; rounds?: Raw[]; revertBy?: string;
  diagramBefore?: unknown; diagramDuring?: unknown; requestedBy?: string; approvedBy?: string; at?: string;
}): { subject: string; html: string } {
  const C = EMAIL;
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
  const ok = o.phase === "changed" || o.phase === "reverted";
  const reverting = o.phase === "reverted" || o.phase === "revert_failed";
  const pac = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const subject = {
    changed: `${o.account}: phone system change made`,
    change_failed: `${o.account}: phone system change NOT made`,
    reverted: `${o.account}: phone system put back as planned`,
    revert_failed: `ACTION NEEDED: ${o.account} phone system was NOT put back`,
  }[o.phase];
  const status = { changed: "Change made", change_failed: "Change not made", reverted: "Put back", revert_failed: "Action needed" }[o.phase];
  const intro = {
    changed: `The change is in place and was checked ${o.rounds?.length ?? 0} times. Nothing else on the phone system moved.${o.revertBy ? " It will be put back automatically, and you'll get another email then." : ""}`,
    change_failed: "The change didn't go through cleanly, so everything it had changed was put back straight away. Callers get the normal setup.",
    reverted: `The temporary change was undone and checked ${o.rounds?.length ?? 0} times against how things were before.`,
    revert_failed: `Nothing was retried. Open Phone system → Change log for ${o.account}, undo the changes by hand, then call the main number to check.`,
  }[o.phase];
  const tone = ok ? { fg: C.good, bg: C.goodTint } : { fg: C.bad, bg: C.badTint };
  const text = (t: string) => esc(t).replace(/\n+/g, "<br>");

  // Status: one panel with the outcome and what it means.
  const statusRow = `<tr><td style="padding:16px 28px 18px;">
    <div style="background:${C.canvas};border:1px solid ${C.line};border-radius:14px;padding:16px 18px;">
      <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${tone.fg};">&#9679;&nbsp; ${esc(status)}</p>
      <p style="margin:0;font-size:14px;line-height:1.6;color:${C.ink};">${esc(intro)}</p>
      ${o.failure ? `<p style="margin:12px 0 0;padding:10px 12px;border-radius:10px;background:${C.badTint};font-size:13px;line-height:1.5;color:${C.bad};"><b>What went wrong:</b> ${esc(o.failure)}</p>` : ""}
    </div>
  </td></tr>`;

  const facts: Array<[string, string]> = [
    ["Customer", o.account],
    ...(o.requestedBy ? [["Requested by", o.requestedBy] as [string, string]] : []),
    ...(o.approvedBy ? [["Approved by", o.approvedBy] as [string, string]] : []),
    ...(o.at ? [[reverting ? "Put back" : o.phase === "changed" ? "Made" : "Tried", `${pac(o.at)} PT`] as [string, string]] : []),
    ...(o.phase === "changed" ? [["Ends", o.revertBy ? `${pac(o.revertBy)} PT, put back automatically` : "Permanent change"] as [string, string]] : []),
  ];
  const factsHtml = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">${facts.map(([k, v], i) => `<tr><td style="padding:7px 12px 7px 0;width:130px;vertical-align:top;font-size:13px;color:${C.subtle};${i ? `border-top:1px solid ${C.line};` : ""}">${esc(k)}</td><td style="padding:7px 0;vertical-align:top;font-size:14px;color:${C.ink};font-weight:600;${i ? `border-top:1px solid ${C.line};` : ""}">${esc(v)}</td></tr>`).join("")}</table>`;

  const numbered = (xs: string[]) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${xs.map((x, i) => `<tr><td width="34" style="width:34px;vertical-align:top;padding:0 0 10px;"><div style="width:24px;height:24px;line-height:24px;border-radius:12px;background:${C.tint};color:${C.brandInk};font-size:12px;font-weight:700;text-align:center;">${i + 1}</div></td><td style="vertical-align:top;padding:2px 0 10px;font-size:14px;line-height:1.55;color:${C.ink};">${esc(x)}</td></tr>`).join("")}</table>`;
  const ticks = (xs: string[]) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${xs.map((x) => `<tr><td width="22" style="width:22px;vertical-align:top;padding:1px 0 6px;font-size:13px;color:${ok ? C.good : C.muted};">&#10003;</td><td style="vertical-align:top;padding:0 0 6px;font-size:14px;line-height:1.55;color:${C.ink};">${esc(x)}</td></tr>`).join("")}</table>`;

  // The call flow as paths of steps; whatever the change adds is picked out in brand colour.
  const before = flowPaths(o.diagramBefore), during = flowPaths(o.diagramDuring);
  const added = changedLabels(before, during);
  const drawPaths = (paths: FlowPath[], mark: boolean) => paths.map((p) => `<div style="border:1px solid ${C.line};border-radius:14px;padding:12px 14px;margin:0 0 8px;background:#ffffff;">${p.when ? `<p style="margin:0 0 8px;font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${C.subtle};">${esc(p.when)}</p>` : ""}<div style="line-height:34px;">${p.nodes.map((n, i) => {
    const isNew = mark && added.has(n.label.toLowerCase());
    const box = `<span style="display:inline-block;vertical-align:middle;border:1px solid ${isNew ? "#f6c7b3" : C.line};background:${isNew ? C.tint : C.soft};border-radius:10px;padding:5px 10px;font-size:13px;line-height:1.3;color:${isNew ? C.brandInk : C.ink};font-weight:600;">${esc(n.label)}${n.detail ? `<span style="display:block;font-weight:500;font-size:11px;color:${isNew ? C.brandInk : C.subtle};">${esc(n.detail)}</span>` : ""}</span>`;
    // The arrow travels with the step after it, so a wrapped line never ends on a dangling arrow.
    return i ? `<span style="display:inline-block;vertical-align:middle;white-space:nowrap;"><span style="display:inline-block;vertical-align:middle;color:${C.subtle};font-size:14px;padding:0 6px;">&rarr;</span>${box}</span>` : box;
  }).join("")}</div></div>`).join("");
  const sideA = reverting ? { t: "During the change", d: during, x: o.flowDuring, mark: true } : { t: "Before", d: before, x: o.flowBefore, mark: false };
  const sideB = reverting
    ? { t: ok ? "Now, back to normal" : "Once it's put back", d: before, x: o.flowBefore, mark: false }
    : { t: ok ? (o.revertBy ? "Now, during the change" : "Now") : "What it would have been", d: during, x: o.flowDuring, mark: true };
  const side = (f: typeof sideA) => (f.d.length || f.x ? `<p style="margin:0 0 8px;font-size:13px;font-weight:700;color:${C.ink};">${esc(f.t)}</p>${f.d.length ? drawPaths(f.d, f.mark) : `<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:${C.muted};">${text(f.x ?? "")}</p>`}<div style="height:6px;line-height:6px;font-size:0;">&nbsp;</div>` : "");
  const legend = added.size ? `<p style="margin:0;font-size:12px;color:${C.subtle};"><span style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${C.tint};border:1px solid #f6c7b3;vertical-align:-1px;"></span>&nbsp; New in this change</p>` : "";
  const flowHtml = side(sideA) + side(sideB) + legend;

  const checks = (o.rounds ?? []).map((r) => {
    const pass = Boolean(r.ok);
    const t = r.at ? new Date(s(r.at)).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", second: "2-digit" }) : "";
    return `<span style="display:inline-block;margin:0 6px 6px 0;padding:5px 11px;border-radius:999px;font-size:12px;font-weight:600;background:${pass ? C.goodTint : C.badTint};color:${pass ? C.good : C.bad};">${pass ? "&#10003;" : "&#10007;"} Check ${esc(s(r.round))}${t ? `<span style="font-weight:500;opacity:.8;"> &middot; ${esc(t)}</span>` : ""}</span>`;
  }).join("");

  const rows = `
    <tr><td style="padding:26px 28px 0;">
      <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:${C.brand};">${esc(o.account)}</p>
      <h1 style="margin:0 0 6px;font-size:24px;line-height:1.25;font-weight:800;letter-spacing:-.02em;color:${C.ink};">${esc(o.title)}</h1>
      <p style="margin:0;font-size:13px;color:${C.muted};">Phone-system change &middot; Job #${o.job}</p>
    </td></tr>
    ${statusRow}
    ${emailSection("Details", factsHtml)}
    ${emailSection(o.phase === "change_failed" ? "What was planned" : "What changed", o.steps?.length ? numbered(o.steps) : "")}
    ${emailSection("Call flow", flowHtml)}
    ${emailSection(o.phase === "change_failed" ? "Put back" : reverting ? "Undone" : "Done on the phone system", o.lines?.length ? ticks(o.lines) : "")}
    ${emailSection("Checks", checks)}
    ${emailSection("The request", o.request ? `<div style="border-left:3px solid ${C.brand};padding:4px 0 4px 14px;font-size:14px;line-height:1.6;color:${C.ink};">${text(o.request)}</div>` : "")}
    ${site ? `<tr><td style="padding:4px 28px 26px;"><a href="${esc(site)}/phone-system/assistant" style="display:inline-block;background:${C.brand};color:#ffffff;text-decoration:none;padding:11px 20px;border-radius:999px;font-size:14px;font-weight:700;">Open in the portal</a></td></tr>` : `<tr><td style="padding:0 0 8px;">&nbsp;</td></tr>`}`;
  return { subject, html: emailShell({ rows, footer: "Sent by the portal's phone-system assistant to the people who look after phone-system changes." }) };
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
      diagramBefore: obj(job.ai)?.diagram_before, diagramDuring: obj(job.ai)?.diagram_during,
      requestedBy: s(job.requested_by), approvedBy: s(job.approved_by), at: new Date().toISOString(),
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
    .select("id, account_id, title, request, plan, flow_before, flow_after, change_ids, verification, notes, updated_at, ai, requested_by, approved_by")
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
