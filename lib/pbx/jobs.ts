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

/** The email for every phase of a job: status, the facts at a glance, what changed, the call flow drawn out, the checks. */
export function jobEmail(o: {
  phase: JobPhase; account: string; title: string; job: number; failure?: string;
  request?: string; flowBefore?: string; flowDuring?: string; steps?: string[];
  /** Done, undone or put back, one line each. */
  lines?: string[]; rounds?: Raw[]; revertBy?: string;
  diagramBefore?: unknown; diagramDuring?: unknown; requestedBy?: string; approvedBy?: string; at?: string;
}): { subject: string; html: string } {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/$/, "");
  const ok = o.phase === "changed" || o.phase === "reverted";
  const pac = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const head = {
    changed: `${o.account}: phone system change made`,
    change_failed: `${o.account}: phone system change NOT made`,
    reverted: `${o.account}: phone system put back as planned`,
    revert_failed: `ACTION NEEDED: ${o.account} phone system was NOT put back`,
  }[o.phase];
  const status = { changed: "Change made", change_failed: "Not made", reverted: "Put back", revert_failed: "Action needed" }[o.phase];
  const intro = {
    changed: `The change is in place and was checked ${o.rounds?.length ?? 0} times; nothing else on the phone system moved.${o.revertBy ? " It will be put back automatically, and you'll get another email then." : ""}`,
    change_failed: "The change didn't go through cleanly, so everything it had changed was put back straight away. Callers get the normal setup.",
    reverted: `The temporary change was undone and checked ${o.rounds?.length ?? 0} times against how things were before.`,
    revert_failed: `Nothing was retried. Open Phone system → Change log for ${o.account}, undo the changes by hand, then call the main number to check.`,
  }[o.phase];

  const F = "font-family:Manrope,'Segoe UI',Arial,sans-serif";
  const ink = "#2b2420", muted = "#6f665f", faint = "#9a918a", line = "#ece7e1", soft = "#f6f3ef", brand = "#df3700";
  const good = ok ? { fg: "#166534", bg: "#e8f6ec" } : { fg: "#9f1239", bg: "#fdecef" };
  const label = (t: string) => `<p style="${F};font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${faint};margin:0 0 8px">${esc(t)}</p>`;
  const block = (t: string, body: string) => (body ? `<tr><td style="padding:18px 28px 0">${label(t)}${body}</td></tr>` : "");
  const para = (t: string) => `<p style="${F};font-size:13px;line-height:1.6;color:${muted};margin:0">${esc(t).replace(/\n+/g, "<br>")}</p>`;

  const glance: Array<[string, string]> = [
    ["Customer", o.account],
    ...(o.requestedBy ? [["Requested by", o.requestedBy] as [string, string]] : []),
    ...(o.approvedBy ? [["Approved by", o.approvedBy] as [string, string]] : []),
    ...(o.at ? [[o.phase === "reverted" || o.phase === "revert_failed" ? "Put back at" : "Made at", `${pac(o.at)} PT`] as [string, string]] : []),
    ...(o.phase === "changed" ? [["Put back", o.revertBy ? `${pac(o.revertBy)} PT (automatic)` : "Permanent change"] as [string, string]] : []),
    ["Job", `#${o.job}`],
  ];
  const glanceHtml = `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid ${line};border-radius:10px;border-collapse:separate;overflow:hidden">${glance.map(([k, v], i) => `<tr><td style="${F};font-size:12px;color:${faint};padding:8px 12px;width:120px;${i ? `border-top:1px solid ${line};` : ""}background:${soft}">${esc(k)}</td><td style="${F};font-size:13px;color:${ink};padding:8px 12px;${i ? `border-top:1px solid ${line};` : ""}">${esc(v)}</td></tr>`).join("")}</table>`;

  const numbered = (xs: string[]) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${xs.map((x, i) => `<tr><td valign="top" style="padding:0 10px 8px 0;width:24px"><div style="${F};width:22px;height:22px;line-height:22px;border-radius:11px;background:${soft};border:1px solid ${line};color:${muted};font-size:11px;font-weight:700;text-align:center">${i + 1}</div></td><td style="${F};font-size:13px;line-height:1.5;color:${ink};padding:2px 0 8px">${esc(x)}</td></tr>`).join("")}</table>`;
  const bullets = (xs: string[]) => `<table role="presentation" width="100%" cellspacing="0" cellpadding="0">${xs.map((x) => `<tr><td valign="top" style="${F};color:${faint};font-size:13px;padding:0 8px 4px 0;width:10px">•</td><td style="${F};font-size:13px;line-height:1.5;color:${ink};padding:0 0 4px">${esc(x)}</td></tr>`).join("")}</table>`;

  // The call flow as paths of boxes; whatever the change adds is picked out in brand colour.
  const before = flowPaths(o.diagramBefore), during = flowPaths(o.diagramDuring);
  const added = changedLabels(before, during);
  const drawPaths = (paths: FlowPath[], mark: boolean) => paths.map((p) => `<div style="border:1px solid ${line};border-radius:10px;padding:10px 12px;margin:0 0 8px">${p.when ? `<p style="${F};font-size:10.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:${faint};margin:0 0 8px">${esc(p.when)}</p>` : ""}<div style="line-height:30px">${p.nodes.map((n, i) => {
    const isNew = mark && added.has(n.label.toLowerCase());
    const box = `<span style="${F};display:inline-block;vertical-align:middle;border:1px solid ${isNew ? "#f3b9a3" : line};background:${isNew ? "#fdeee8" : soft};border-radius:7px;padding:4px 9px;font-size:12px;line-height:1.3;color:${isNew ? "#b42d00" : ink};font-weight:600">${esc(n.label)}${n.detail ? `<span style="display:block;font-weight:400;font-size:10.5px;color:${isNew ? "#c2410c" : faint}">${esc(n.detail)}</span>` : ""}</span>`;
    return (i ? `<span style="${F};display:inline-block;vertical-align:middle;color:${faint};font-size:13px;padding:0 5px">&rarr;</span>` : "") + box;
  }).join("")}</div></div>`).join("");
  const reverting = o.phase === "reverted" || o.phase === "revert_failed";
  const flowA = reverting ? { t: "During the change", d: during, x: o.flowDuring, mark: true } : { t: "Before", d: before, x: o.flowBefore, mark: false };
  const flowB = reverting
    ? { t: ok ? "Now, back to normal" : "Once it's put back", d: before, x: o.flowBefore, mark: false }
    : { t: ok ? (o.revertBy ? "Now, during the change" : "Now") : "What it would have been", d: during, x: o.flowDuring, mark: true };
  const flowPart = (f: typeof flowA) => (f.d.length || f.x ? `<p style="${F};font-size:12px;font-weight:700;color:${ink};margin:0 0 6px">${esc(f.t)}</p>${f.d.length ? drawPaths(f.d, f.mark) : `<div style="margin:0 0 8px">${para(f.x ?? "")}</div>`}` : "");
  const flowHtml = flowPart(flowA) + flowPart(flowB) + (added.size && (flowA.mark || flowB.mark) ? `<p style="${F};font-size:11px;color:${faint};margin:2px 0 0"><span style="display:inline-block;width:9px;height:9px;border-radius:2px;background:#fdeee8;border:1px solid #f3b9a3;vertical-align:-1px"></span>&nbsp; New in this change</p>` : "");

  const checks = (o.rounds ?? []).map((r) => {
    const pass = Boolean(r.ok);
    const t = r.at ? new Date(s(r.at)).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit", second: "2-digit" }) : "";
    return `<span style="${F};display:inline-block;margin:0 6px 6px 0;padding:5px 10px;border-radius:999px;font-size:12px;font-weight:600;background:${pass ? "#e8f6ec" : "#fdecef"};color:${pass ? "#166534" : "#9f1239"}">${pass ? "&#10003;" : "&#10007;"} Check ${esc(s(r.round))}${t ? ` <span style="font-weight:400;opacity:.8">· ${esc(t)}</span>` : ""}</span>`;
  }).join("");

  const html = `<!doctype html><html><body style="margin:0;padding:0;background:#faf8f5">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#faf8f5"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="600" cellspacing="0" cellpadding="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid ${line};border-radius:16px;overflow:hidden">
<tr><td style="height:4px;background:${brand};font-size:0;line-height:0">&nbsp;</td></tr>
<tr><td style="padding:24px 28px 0">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr>
    <td style="${F};font-size:12px;color:${faint};letter-spacing:.04em">Atlantis Portal &nbsp;·&nbsp; Phone system</td>
    <td align="right"><span style="${F};display:inline-block;padding:4px 11px;border-radius:999px;font-size:12px;font-weight:700;background:${good.bg};color:${good.fg}">${esc(status)}</span></td>
  </tr></table>
  <h1 style="${F};font-size:21px;line-height:1.3;font-weight:800;color:${ink};margin:12px 0 6px">${esc(o.title)}</h1>
  <p style="${F};font-size:14px;line-height:1.6;color:${muted};margin:0">${esc(intro)}</p>
  ${o.failure ? `<div style="${F};margin:14px 0 0;padding:12px 14px;border-radius:10px;background:#fdecef;color:#9f1239;font-size:13px;line-height:1.5"><b>What went wrong:</b> ${esc(o.failure)}</div>` : ""}
</td></tr>
${block("At a glance", glanceHtml)}
${block(o.phase === "change_failed" ? "What was planned" : "What changed", o.steps?.length ? numbered(o.steps) : "")}
${block("Call flow", flowHtml)}
${block(o.phase === "change_failed" ? "Put back" : reverting ? "Undone" : "Done on the phone system", o.lines?.length ? bullets(o.lines) : "")}
${block("Checks", checks)}
${block("The request", o.request ? `<div style="border-left:3px solid ${line};padding:2px 0 2px 12px">${para(o.request)}</div>` : "")}
<tr><td style="padding:22px 28px 26px">
  ${site ? `<a href="${esc(site)}/phone-system/assistant" style="${F};display:inline-block;background:${brand};color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:999px;font-size:14px;font-weight:600">Open in the portal</a>` : ""}
  <p style="${F};font-size:11.5px;color:${faint};margin:16px 0 0">Sent by the Atlantis Portal's phone-system assistant to the people who look after phone-system changes.</p>
</td></tr>
</table></td></tr></table></body></html>`;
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
