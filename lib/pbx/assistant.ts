import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getErrorMessage } from "@/lib/utils";
import { setMenuGreeting } from "./attendants";
import { getChange } from "./changes";
import { PbxError, type SystemCtx } from "./guard";
import { jobEmail, notifyJob } from "./jobs";
import { updateNumber } from "./numbers";
import { listSchedules, sameDates, updateSchedule, type Day, type Range } from "./schedules";
import { getSettings } from "./settings";
import { differences, study, type Study } from "./study";
import { undoChange } from "./undo";
import { askedText, baseRequest, staffReplies } from "./request-text";
import { FLOW_SCHEMA, flowPaths } from "./flow";

/**
 * The phone-system assistant. Staff describe a change in words; the AI plans
 * it from a read-only study of the customer's phone system; a staff member
 * approves; the portal (not the AI) carries out the typed steps through the
 * logged, undoable lib/pbx writes, checks the result three times against the
 * study, and puts everything back at revert_by (lib/pbx/jobs.ts). The AI never
 * writes to the phone system itself and can only pick from these actions,
 * each proven on a demo account first:
 *
 *   set_hours          a schedule's weekly hours (empty = closed all week)
 *   set_menu_greeting  what an auto attendant says (text to speech)
 *   route_number       a phone number straight to an extension or menu
 *
 * Anything else comes back as "can't do" for a person to handle.
 */

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const db = () => createServiceRoleClient();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const DAYS: Day[] = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const ROUNDS = 3;
const ROUND_GAP_MS = 20000;

export type Step =
  | { action: "set_hours"; summary: string; why: string; schedule: string; weekly: Record<Day, Range[]> }
  | { action: "set_menu_greeting"; summary: string; why: string; menu: string; script: string; voice: string }
  | { action: "route_number"; summary: string; why: string; number: string; to: string }
  | { action: "set_dates"; summary: string; why: string; schedule: string; dates: DateRange[] };

type DateRange = { fromDate: string; fromTime: string; toDate: string; toTime: string };

export const aiEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "understood", "flow_before", "flow_during", "diagram_before", "diagram_during", "steps", "cannot_do", "questions", "start_at", "revert_by"],
  properties: {
    title: { type: "string" },
    understood: { type: "string" },
    flow_before: { type: "string" },
    flow_during: { type: "string" },
    diagram_before: FLOW_SCHEMA,
    diagram_during: FLOW_SCHEMA,
    steps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["action", "summary", "why", "schedule", "weekly", "dates", "menu", "script", "voice", "number", "to"],
        properties: {
          action: { type: "string", enum: ["set_hours", "set_dates", "set_menu_greeting", "route_number"] },
          summary: { type: "string" },
          why: { type: "string" },
          schedule: { type: "string" },
          weekly: {
            type: "array",
            items: { type: "object", additionalProperties: false, required: ["day", "from", "to"], properties: { day: { type: "string", enum: DAYS }, from: { type: "string" }, to: { type: "string" } } },
          },
          dates: {
            type: "array",
            items: { type: "object", additionalProperties: false, required: ["from_date", "from_time", "to_date", "to_time"], properties: { from_date: { type: "string" }, from_time: { type: "string" }, to_date: { type: "string" }, to_time: { type: "string" } } },
          },
          menu: { type: "string" },
          script: { type: "string" },
          voice: { type: "string" },
          number: { type: "string" },
          to: { type: "string" },
        },
      },
    },
    cannot_do: { type: "array", items: { type: "string" } },
    questions: { type: "array", items: { type: "string" } },
    start_at: { type: "string" },
    revert_by: { type: "string" },
  },
} as const;

interface AiPlan {
  title: string; understood: string; flow_before: string; flow_during: string; diagram_before: unknown; diagram_during: unknown;
  steps: Array<{ action: Step["action"]; summary: string; why: string; schedule: string; weekly: Array<{ day: Day; from: string; to: string }>; dates: Array<{ from_date: string; from_time: string; to_date: string; to_time: string }>; menu: string; script: string; voice: string; number: string; to: string }>;
  cannot_do: string[]; questions: string[]; start_at: string; revert_by: string;
}

const SYSTEM = `You plan changes to a business phone system for Atlantis Utility's staff. You are given the customer's request and a full read-only study of their phone system: phone numbers and where each routes, schedules (business hours), every extension's answer rules per schedule, auto-attendant menus (greeting script, keys, what happens with no key or a wrong key), call queues and agents, and their recent calls.

First work out how calls flow today, in plain words a receptionist would understand (flow_before): for each number, what happens in and out of hours, which menu plays, where voicemail goes. Then plan the smallest change that does what was asked, and describe how calls will flow while it is in place (flow_during).

You can only use these actions; the portal carries them out, logs them and can undo them:
- set_hours: replace one existing schedule's weekly hours (schedule = its exact name; weekly = the open ranges, day + from/to as 24h HH:MM; an empty list closes it all week). Use it e.g. to close a business for a holiday: with no open hours every call takes the after-hours path.
- set_dates: replace the dates of an existing specific-dates schedule (e.g. one named "holiday"); schedule = its exact name; dates = the COMPLETE list it should have afterwards, each from_date/to_date YYYY-MM-DD and from_time/to_time 24h HH:MM (a whole day is 00:00 to 23:59). Keep the dates it has unless asked to remove or replace them. Use it to add or move holiday closures on a schedule that already drives a holiday menu or rule.
- set_menu_greeting: replace what an existing auto-attendant menu says (menu = its extension; script = the words; voice = keep the voice it uses now unless asked).
- route_number: send one existing phone number straight to an existing extension or menu (number = 11 digits; to = the extension).

Rules learned on this phone system:
- A new answer rule can't be put ahead of existing ones and rules can't be reordered, so don't plan new rules or schedules; change existing pieces (hours, greetings) instead.
- A menu's "no key pressed" / "wrong key" behaviour can't be changed here. When the greeting tells callers to press a key, check what that key does in the study.
- Numbers whose route is "to-user-residential" skip time rules entirely; time-of-day numbers ("to-user") follow the extension's answer rules.
- Never invent extensions, numbers, schedules or menus that aren't in the study.

How to write it (staff read this on a phone, in a side panel and in an email, so keep it tidy):
- title: 4 to 9 words, e.g. "Add 2026–27 holiday dates for The Wharf".
- understood: one or two sentences, at most 40 words, saying what will happen and when. No lists, no repetition of the request.
- each step's summary: one line, at most 20 words, starting with a verb ("Replace the 2025 holiday dates with…"). why: one short sentence.
- flow_before / flow_during: short plain paragraphs, one per situation, a receptionist could follow.
- diagram_before / diagram_during: the same flows drawn as paths. One path per situation that behaves differently (1 to 4 paths), "when" naming it ("Open hours · Mon–Fri 9:30–7", "Christmas Day", "Any other time"). nodes run left to right from the caller to where the call ends, 2 to 6 of them. kind is one of caller, number, schedule, menu, key, queue, ring, extension, voicemail, message, outside, hangup. label is 1 to 4 words ("805-648-5035", "5 main numbers", "Holiday menu 804", "Press 0", "Voicemail 101", "Store team"); detail is optional and short ("rings 20 s", "holiday greeting"). Put numbers that behave the same in one node. diagram_during is how calls go while the change is in place (or after it, for a permanent change); draw every path, not only the changed one, so the two can be compared.

Times: "now" and the customer's time zone are given. start_at and revert_by are ISO 8601 with the offset for that time zone ("" for start_at = as soon as staff approve; "" for revert_by = the change is permanent). A temporary change (a closure, a holiday) must have revert_by: the moment normal service should be back (e.g. the opening time on the day they reopen).

If the request is unclear or needs a decision (which menu, exact dates, wording), ask in questions and leave steps empty rather than guessing. Put anything asked for that these actions can't do in cannot_do, with why. Greeting scripts must be ready to speak: polite, short, no placeholders. Unused step fields are "" (weekly: [], dates: []). Write summaries in plain English.`;

/** A compact copy of the study for the AI: no ids it doesn't need. */
function forAi(st: Study) {
  return {
    numbers: st.numbers,
    schedules: st.schedules.map((x) => ({ name: x.name, type: x.type, weekly: x.weekly, dates: x.dates, holidays: x.holidays, usedBy: x.usedBy })),
    extensions: st.users,
    answerRules: st.forwarding,
    menus: st.menus,
    queues: st.queues,
    recentCalls: st.calls,
  };
}

function nowIn(tz: string): string {
  return new Date().toLocaleString("en-US", { timeZone: tz, weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

/** Checks the AI's steps against the study; returns the steps the portal will carry out, and any problems. */
function validate(plan: AiPlan, st: Study): { steps: Step[]; problems: string[] } {
  const problems: string[] = [];
  const steps: Step[] = [];
  const hhmm = /^([01]\d|2[0-3]):[0-5]\d$/;
  for (const [i, x] of plan.steps.entries()) {
    const n = `Step ${i + 1}`;
    if (x.action === "set_hours") {
      const sch = st.schedules.find((y) => y.name === x.schedule);
      if (!sch) { problems.push(`${n}: there's no schedule called "${x.schedule}".`); continue; }
      if (sch.type !== "days-of-week") { problems.push(`${n}: "${x.schedule}" isn't a weekly schedule, so its hours can't be set this way.`); continue; }
      const weekly = Object.fromEntries(DAYS.map((d) => [d, [] as Range[]])) as Record<Day, Range[]>;
      let bad = false;
      for (const r of x.weekly) {
        if (!DAYS.includes(r.day) || !hhmm.test(r.from) || !hhmm.test(r.to) || r.from >= r.to) { bad = true; break; }
        weekly[r.day].push({ from: r.from, to: r.to });
      }
      if (bad) { problems.push(`${n}: the hours for "${x.schedule}" aren't valid times.`); continue; }
      steps.push({ action: "set_hours", summary: x.summary, why: x.why, schedule: x.schedule, weekly });
    } else if (x.action === "set_dates") {
      const sch = st.schedules.find((y) => y.name === x.schedule);
      if (!sch) { problems.push(`${n}: there's no schedule called "${x.schedule}".`); continue; }
      if (sch.type !== "specific-dates") { problems.push(`${n}: "${x.schedule}" isn't a dates schedule, so its dates can't be set this way.`); continue; }
      const ymd = /^\d{4}-\d{2}-\d{2}$/;
      const dates = (x.dates ?? []).map((d) => ({ fromDate: d.from_date, fromTime: d.from_time || "00:00", toDate: d.to_date || d.from_date, toTime: d.to_time || "23:59" }));
      if (!dates.length || dates.some((d) => !ymd.test(d.fromDate) || !ymd.test(d.toDate) || !hhmm.test(d.fromTime) || !hhmm.test(d.toTime) || `${d.toDate} ${d.toTime}` <= `${d.fromDate} ${d.fromTime}`)) {
        problems.push(`${n}: the dates for "${x.schedule}" aren't valid.`); continue;
      }
      steps.push({ action: "set_dates", summary: x.summary, why: x.why, schedule: x.schedule, dates });
    } else if (x.action === "set_menu_greeting") {
      const m = st.menus.find((y) => y.user === x.menu);
      if (!m) { problems.push(`${n}: there's no menu ${x.menu}.`); continue; }
      const script = x.script.replace(/\s+/g, " ").trim();
      if (!script || script.length > 1500) { problems.push(`${n}: the greeting is empty or too long.`); continue; }
      if (/\[|\{|<|TBD|XX/.test(script)) { problems.push(`${n}: the greeting still has a placeholder in it.`); continue; }
      steps.push({ action: "set_menu_greeting", summary: x.summary, why: x.why, menu: x.menu, script, voice: x.voice || m.greeting?.voice || "Matthew" });
    } else if (x.action === "route_number") {
      const num = st.numbers.find((y) => y.number === x.number.replace(/\D/g, ""));
      if (!num) { problems.push(`${n}: ${x.number} isn't one of this customer's numbers.`); continue; }
      if (!st.users.some((u) => u.user === x.to)) { problems.push(`${n}: there's no extension ${x.to}.`); continue; }
      steps.push({ action: "route_number", summary: x.summary, why: x.why, number: num.number, to: x.to });
    }
  }
  return { steps, problems };
}

/** Studies the customer's phone system and asks the AI for a plan; saves it as a 'planned' job. */
export async function planJob(ctx: SystemCtx, request: string): Promise<number> {
  if (!aiEnabled()) throw new PbxError("AI features aren't switched on for the portal yet.", 409);
  const text = request.trim().slice(0, 12000);
  if (!text) throw new PbxError("Describe what needs to change.");
  const [st, settings] = await Promise.all([study(ctx.domain), getSettings(ctx.domain).catch(() => null)]);
  const tz = settings?.settings.timeZone || "America/Los_Angeles";

  const client = new Anthropic();
  const msg = await client.messages.stream({
    model: "claude-opus-5-5",
    max_tokens: 32000,
    thinking: { type: "adaptive" },
    output_config: { format: { type: "json_schema", schema: SCHEMA as unknown as Record<string, unknown> } },
    system: SYSTEM,
    messages: [{
      role: "user",
      content: `Customer: ${ctx.accountName}\nTime zone: ${tz}\nNow: ${nowIn(tz)}\n\n<request>\n${text}\n</request>\n\n<phone_system_study>\n${JSON.stringify(forAi(st))}\n</phone_system_study>`,
    }],
  } as Parameters<typeof client.messages.stream>[0]).finalMessage();
  if (msg.stop_reason === "refusal") throw new PbxError("The assistant declined this request.");
  if (msg.stop_reason === "max_tokens") throw new PbxError("The assistant's plan was cut off. Try a shorter request.");
  const raw = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  let plan: AiPlan;
  try { plan = JSON.parse(raw) as AiPlan; } catch { throw new PbxError("The assistant's answer couldn't be read. Try again."); }

  const { steps, problems } = validate(plan, st);
  const iso = (v: string) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  const startAt = iso(plan.start_at);
  const revertBy = iso(plan.revert_by);
  if (plan.revert_by && !revertBy) problems.push("The put-back time isn't a valid date.");
  if (revertBy && Date.parse(revertBy) <= Date.parse(startAt ?? new Date().toISOString())) problems.push("The put-back time is before the change would start.");

  const { data, error } = await db().from("pbx_jobs").insert({
    account_id: ctx.accountId,
    title: plan.title.slice(0, 200) || text.slice(0, 80),
    request: text,
    requested_by: ctx.by,
    done_by: "Assistant",
    status: "planned",
    flow_before: plan.flow_before,
    flow_after: plan.flow_during,
    snapshot_before: st,
    plan: steps.map((x, i) => ({ step: i + 1, what: x.summary, why: x.why })),
    steps,
    ai: { understood: plan.understood, cannot_do: plan.cannot_do, questions: plan.questions, problems, raw_steps: plan.steps, diagram_before: flowPaths(plan.diagram_before), diagram_during: flowPaths(plan.diagram_during) },
    trial: { note: "Uses only actions already proven on the AT Demo account (2026-12-23), so no separate trial." },
    start_at: startAt,
    revert_by: revertBy,
    revert_plan: revertBy ? [{ step: "Undo every change this job made, newest first, then check 3 times against the study taken before." }] : [],
  }).select("id").single();
  if (error) {
    if (/column|status_check/.test(error.message)) throw new PbxError("Run supabase/migration-pbx-assistant.sql first.", 409);
    throw error;
  }
  return Number(data.id);
}

async function apply(ctx: SystemCtx, step: Step): Promise<void> {
  if (step.action === "set_hours") {
    const sch = (await listSchedules(ctx.domain)).find((x) => x.name === step.schedule);
    if (!sch) throw new PbxError(`The schedule ${step.schedule} isn't there any more.`, 404);
    await updateSchedule(ctx, sch.id, { weekly: step.weekly });
  } else if (step.action === "set_dates") {
    const sch = (await listSchedules(ctx.domain)).find((x) => x.name === step.schedule);
    if (!sch) throw new PbxError(`The schedule ${step.schedule} isn't there any more.`, 404);
    await updateSchedule(ctx, sch.id, { dates: step.dates });
  } else if (step.action === "set_menu_greeting") {
    await setMenuGreeting(ctx, step.menu, { script: step.script, voice: step.voice });
  } else {
    await updateNumber(ctx, step.number, { route: { kind: "user", to: step.to } });
  }
}

/** Whether the phone system now shows what a step was meant to leave. */
function stepHolds(step: Step, st: Study): boolean {
  const canon = (w: unknown) => JSON.stringify(DAYS.map((d) => ((w as Record<string, Range[]> | null)?.[d] ?? []).map((r) => `${r.from}-${r.to}`)));
  if (step.action === "set_hours") return canon(st.schedules.find((x) => x.name === step.schedule)?.weekly ?? null) === canon(step.weekly);
  if (step.action === "set_dates") return sameDates((st.schedules.find((x) => x.name === step.schedule)?.dates ?? null) as DateRange[] | null, step.dates);
  if (step.action === "set_menu_greeting") return st.menus.find((x) => x.user === step.menu)?.greeting?.script === step.script;
  return st.numbers.find((x) => x.number === step.number)?.to === step.to;
}
const stepKeys = (step: Step) => (step.action === "set_hours" || step.action === "set_dates" ? [`schedule ${step.schedule}`] : step.action === "set_menu_greeting" ? [`menu ${step.menu} greeting`] : [`number ${step.number}`]);

/** Carries out an approved job: the steps, three checks ~20 s apart, the record, the emails. Undoes everything on any failure. */
export async function executeJob(jobId: number): Promise<{ ok: boolean; message: string }> {
  const { data: claimed } = await db().from("pbx_jobs").update({ status: "running", started_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", jobId).in("status", ["approved", "planned"]).select("*");
  const job = claimed?.[0] as Raw | undefined;
  if (!job) return { ok: false, message: "That job isn't waiting to be carried out." };
  const { data: acct } = await db().from("accounts").select("id, name, domain").eq("id", s(job.account_id)).single();
  const by = `${s(job.approved_by) || "staff"} via assistant`;
  const ctx: SystemCtx = { accountId: s(acct!.id), accountName: s(acct!.name), domain: s(acct!.domain), by };
  const steps = (job.steps as Step[]) ?? [];

  const before = await study(ctx.domain, { calls: false });
  const { data: last } = await db().from("pbx_changes").select("id").eq("account_id", ctx.accountId).order("id", { ascending: false }).limit(1);
  const fromId = Number(last?.[0]?.id ?? 0);
  const madeIds = async () => {
    const { data } = await db().from("pbx_changes").select("id").eq("account_id", ctx.accountId).eq("by_email", by).eq("ok", true).gt("id", fromId).order("id");
    return (data ?? []).map((r) => Number(r.id));
  };

  let failure = "";
  const done: string[] = [];
  for (const step of steps) {
    try { await apply(ctx, step); done.push(step.summary); } catch (err) { failure = `"${step.summary}" failed: ${getErrorMessage(err, "refused")}`; break; }
  }
  const rounds: Raw[] = [];
  if (!failure) {
    const expected = new Set(steps.flatMap(stepKeys));
    for (let r = 1; r <= ROUNDS; r++) {
      if (r > 1) await sleep(ROUND_GAP_MS);
      const now = await study(ctx.domain, { calls: false });
      const unexpected = differences(before, now).filter(([k]) => !expected.has(k));
      const missing = steps.filter((x) => !stepHolds(x, now)).map((x) => x.summary);
      rounds.push({ round: r, at: new Date().toISOString(), ok: !unexpected.length && !missing.length, unexpected, missing });
    }
    const bad = rounds.find((x) => !x.ok);
    if (bad) failure = (bad.missing as string[]).length ? `After the change, the phone system doesn't show: ${(bad.missing as string[]).join("; ")}.` : `Something else changed at the same time: ${(bad.unexpected as string[][]).map((d) => d[0]).join(", ")}.`;
  }
  const ids = await madeIds();

  // Any failure: put back whatever was done, newest first.
  const putBack: string[] = [];
  if (failure) {
    for (const id of [...ids].reverse()) {
      try { const c = await getChange(ctx.accountId, id); if (c) putBack.push(await undoChange(ctx, c)); } catch (err) { putBack.push(`#${id} couldn't be put back: ${getErrorMessage(err, "refused")}`); }
    }
  }
  await db().from("pbx_jobs").update({
    status: failure ? "failed" : "done",
    change_ids: ids,
    verification: [...((job.verification as unknown[]) ?? []), { kind: "after change", at: new Date().toISOString(), done, rounds, ok: !failure, ...(failure ? { error: failure, put_back: putBack } : {}) }],
    notes: [s(job.notes), failure ? `Failed and put back ${new Date().toISOString()}: ${failure}` : `Carried out ${new Date().toISOString()}.`].filter(Boolean).join("\n"),
    updated_at: new Date().toISOString(),
  }).eq("id", jobId);

  const revertBy = s(job.revert_by);
  await notifyJob({
    accountId: ctx.accountId,
    kind: failure ? "phone.change_failed" : "phone.changed",
    title: failure ? `Couldn't make "${s(job.title)}"` : `Made "${s(job.title)}"`,
    detail: failure ? `${failure} Everything it changed was put back.` : revertBy ? `Checked ${ROUNDS} times. Put back automatically ${new Date(revertBy).toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" })} Pacific.` : `Checked ${ROUNDS} times.`,
    email: jobEmail({
      phase: failure ? "change_failed" : "changed", account: ctx.accountName, title: s(job.title), job: jobId,
      failure, request: askedText(s(job.request)), flowBefore: s(job.flow_before), flowDuring: s(job.flow_after),
      diagramBefore: (job.ai as Raw | null)?.diagram_before, diagramDuring: (job.ai as Raw | null)?.diagram_during,
      requestedBy: s(job.requested_by), approvedBy: s(job.approved_by), at: new Date().toISOString(),
      steps: steps.map((x) => x.summary), lines: failure ? putBack : done, rounds, revertBy,
    }),
    meta: { job: jobId, changes: ids },
  });
  return failure ? { ok: false, message: `${failure} Everything it changed was put back.` } : { ok: true, message: `Done and checked ${ROUNDS} times.` };
}

/**
 * A plan answered or changed by staff: the original request, what the last
 * plan said, and their reply, planned again from a fresh study. The old plan
 * is discarded; nothing on the phone system has changed either way.
 */
export async function revisePlan(ctx: SystemCtx, jobId: number, reply: string): Promise<number> {
  const text = reply.trim().slice(0, 3000);
  if (!text) throw new PbxError("Say what to change, or answer the questions.");
  const { data: job } = await db().from("pbx_jobs").select("id, request, status, plan, ai").eq("id", jobId).eq("account_id", ctx.accountId).maybeSingle();
  if (!job) throw new PbxError("That plan isn't there any more.", 404);
  if (job.status !== "planned") throw new PbxError("Only a plan that hasn't been approved can be changed.");
  const ai = (job.ai ?? {}) as { understood?: string; questions?: string[]; cannot_do?: string[] };
  const previous = [
    ai.understood && `Understood as: ${ai.understood}`,
    ((job.plan as Array<{ what?: string }>) ?? []).length ? `Steps planned: ${((job.plan as Array<{ what?: string }>) ?? []).map((x) => x.what).join("; ")}` : "No steps were planned.",
    ai.questions?.length ? `Questions asked: ${ai.questions.join(" | ")}` : "",
    ai.cannot_do?.length ? `Said it couldn't do: ${ai.cannot_do.join(" | ")}` : "",
  ].filter(Boolean).join("\n");
  const original = String(job.request ?? "");
  const earlier = staffReplies(original);
  const replies = [...earlier, text].map((r) => `<staff_reply>\n${r}\n</staff_reply>`).join("\n");
  const id = await planJob(ctx, `${baseRequest(original)}\n\n<previous_plan>\n${previous}\n</previous_plan>\n\n${replies}\nPlan again with these replies taken into account; the latest one wins where they differ.`);
  await db().from("pbx_jobs").update({ status: "discarded", notes: `Replaced by plan #${id} after: ${text.slice(0, 500)}`, updated_at: new Date().toISOString() }).eq("id", jobId).eq("status", "planned");
  return id;
}

/** Staff approval: now, or at start_at by the timer. */
export async function approveJob(ctx: SystemCtx, jobId: number): Promise<{ ok: boolean; message: string; scheduled?: string }> {
  const { data: job } = await db().from("pbx_jobs").select("id, status, steps, ai, start_at").eq("id", jobId).eq("account_id", ctx.accountId).maybeSingle();
  if (!job) throw new PbxError("That plan isn't there any more.", 404);
  if (job.status !== "planned") throw new PbxError("That plan has been handled already.", 409);
  const ai = (job.ai ?? {}) as Raw;
  if (((ai.problems as unknown[]) ?? []).length) throw new PbxError("The plan has problems to fix first. Ask again with more detail.", 409);
  if (!((job.steps as unknown[]) ?? []).length) throw new PbxError("There's nothing in the plan to carry out.", 409);
  const later = job.start_at && Date.parse(s(job.start_at)) > Date.now() + 60000;
  const { error } = await db().from("pbx_jobs").update({ approved_by: ctx.by, approved_at: new Date().toISOString(), status: later ? "approved" : "planned", updated_at: new Date().toISOString() }).eq("id", jobId).eq("status", "planned");
  if (error) throw error;
  if (later) {
    await db().from("pbx_jobs").update({ status: "approved" }).eq("id", jobId);
    return { ok: true, message: "Approved. It will be made at the start time.", scheduled: s(job.start_at) };
  }
  return executeJob(jobId);
}

export async function discardJob(ctx: SystemCtx, jobId: number): Promise<void> {
  const { error } = await db().from("pbx_jobs").update({ status: "discarded", updated_at: new Date().toISOString() }).eq("id", jobId).eq("account_id", ctx.accountId).in("status", ["planned", "approved"]);
  if (error) throw error;
}

/** Run from the every-minute timer: approved jobs whose start time has come. */
export async function runDueStarts(): Promise<Array<{ job: number; ok: boolean; message: string }>> {
  const { data, error } = await db().from("pbx_jobs").select("id").eq("status", "approved").lte("start_at", new Date().toISOString()).order("start_at").limit(1);
  if (error) return [];
  const out = [];
  for (const j of data ?? []) {
    try { out.push({ job: Number(j.id), ...(await executeJob(Number(j.id))) }); } catch (err) { out.push({ job: Number(j.id), ok: false, message: getErrorMessage(err, "failed") }); }
  }
  return out;
}

export async function listJobs(accountId: string) {
  const { data, error } = await db().from("pbx_jobs")
    .select("id, title, request, requested_by, approved_by, status, flow_before, flow_after, plan, steps, ai, verification, start_at, revert_by, reverted_at, change_ids, created_at, updated_at")
    .eq("account_id", accountId).neq("status", "discarded").order("created_at", { ascending: false }).limit(50);
  if (error) {
    if (/pbx_jobs|column/.test(error.message)) return { jobs: [], missing: true };
    throw error;
  }
  const jobs = (data ?? []).map((j) => ({ ...j, request: baseRequest(String(j.request ?? "")), replies: staffReplies(String(j.request ?? "")) }));
  return { jobs, missing: false };
}
