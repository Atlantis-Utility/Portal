import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getSubscribers } from "@/lib/ringlogix";
import { callDetail, summariesEnabled, type TranscriptLine } from "@/lib/call-intel";
import { loadCalls, type CallRecord } from "@/lib/inbox";
import { formatPhone } from "@/lib/utils";

/**
 * Call -> task. Every minute (the workflows cron), for each account that has
 * it switched on (`accounts.ai_call_tasks`, migration-call-tasks.sql):
 *
 *   1. answered outside calls since it was switched on, long enough to
 *      matter, whose transcript RingLogix has finished;
 *   2. Claude reads the transcript and decides whether the call left
 *      something for us to do;
 *   3. if it did, a task goes on the board, assigned to whoever took the
 *      call (their extension -> phone_extensions -> their name), tagged
 *      Follow up.
 *
 * Each call is looked at once (`call_tasks`, keyed by account and call), so
 * a task deleted from the board stays deleted.
 */

const MIN_TALK_SEC = 20;
/** RingLogix needs a few minutes after a call ends to finish the transcript. */
const SETTLE_MS = 3 * 60_000;
/** A call still without a transcript this long after it ended never gets one. */
const GIVE_UP_MS = 3 * 60 * 60_000;
const MAX_ATTEMPTS = 3;
const TIME_ZONE = "America/Los_Angeles";

const db = () => createServiceRoleClient();

interface Account { id: string; name: string; domain: string; since: string | null }

export interface CallTaskRun {
  account: string;
  cdr: string;
  outcome: "created" | "none" | "skipped" | "error";
  detail?: string;
}

/** The task Claude asked for, as its JSON answer (structured output). */
interface Analysis {
  follow_up: boolean;
  reason: string;
  title: string;
  details: string;
  due_date: string;
  priority: "high" | "medium" | "low";
}

const SCHEMA = {
  type: "object",
  properties: {
    follow_up: { type: "boolean", description: "True only if the call left a concrete action for our side." },
    reason: { type: "string", description: "One short sentence: why a task is or isn't needed." },
    title: { type: "string", description: "The task, as an imperative under 80 characters, naming the customer. Empty when follow_up is false." },
    details: { type: "string", description: "One or two plain sentences, under 220 characters: the context and what needs doing. No lists, no step-by-step. Empty when follow_up is false." },
    due_date: { type: "string", description: "YYYY-MM-DD if a deadline was stated or clearly implied, otherwise empty." },
    priority: { type: "string", enum: ["high", "medium", "low"] },
  },
  required: ["follow_up", "reason", "title", "details", "due_date", "priority"],
  additionalProperties: false,
} as const;

const dayIn = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
const whenIn = (ms: number) => new Intl.DateTimeFormat("en-US", { timeZone: TIME_ZONE, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(ms);
const minutes = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

async function enabledAccounts(): Promise<Account[]> {
  const { data, error } = await db()
    .from("accounts")
    .select("id, name, domain, status, ai_call_tasks, ai_call_tasks_since")
    .eq("ai_call_tasks", true);
  // Before migration-call-tasks.sql the column isn't there: nothing is on.
  if (error) return [];
  return (data ?? [])
    .filter((a) => a.status !== "suspended")
    .map((a) => ({ id: String(a.id), name: String(a.name), domain: String(a.domain), since: (a.ai_call_tasks_since as string | null) ?? null }));
}

/** Who answers as an extension: the portal person it's assigned to, by name. */
async function peopleByExtension(account: Account): Promise<Map<string, string>> {
  const [{ data: exts }, { data: people }, subs] = await Promise.all([
    db().from("phone_extensions").select("email, extension").eq("account_id", account.id),
    db().from("employees").select("name, email, status").eq("account_id", account.id),
    (getSubscribers(account.domain) as Promise<Array<{ user?: string; first_name?: string; last_name?: string }>>).catch(() => []),
  ]);
  const byEmail = new Map((people ?? []).filter((p) => p.status !== "inactive").map((p) => [String(p.email ?? "").toLowerCase(), String(p.name ?? "").trim()]));
  const names = new Set([...byEmail.values()].map((n) => n.toLowerCase()));
  const out = new Map<string, string>();
  // Without an assignment, an extension whose RingLogix name is exactly a
  // portal person's name is taken to be theirs.
  for (const s of subs ?? []) {
    const name = `${s.first_name ?? ""} ${s.last_name ?? ""}`.replace(/\s+/g, " ").trim();
    if (s.user && name && names.has(name.toLowerCase())) {
      out.set(String(s.user), [...byEmail.values()].find((n) => n.toLowerCase() === name.toLowerCase())!);
    }
  }
  for (const e of exts ?? []) {
    const name = byEmail.get(String(e.email ?? "").toLowerCase());
    if (name) out.set(String(e.extension), name);
  }
  return out;
}

function eligible(c: CallRecord, sinceMs: number, now: number): boolean {
  const ended = c.at + c.talkSec * 1000;
  return c.direction !== "internal" && !c.featureCode && c.answered && c.talkSec >= MIN_TALK_SEC && c.transcribed
    && c.at >= sinceMs && now - ended >= SETTLE_MS;
}

async function analyse(input: {
  company: string; taker: string; caller: string; direction: "in" | "out"; at: number; lines: TranscriptLine[];
}): Promise<Analysis> {
  const transcript = input.lines.map((l) => `${l.speaker}${l.internal ? ` (${input.company})` : ""}: ${l.text}`).join("\n");
  const client = new Anthropic();
  const response = await client.messages.create({
    // Did this call leave work to do, and what would the card say. That is a
    // decision with a schema around it, not a problem: it runs once per
    // answered call across every account, so it runs on the cheap model.
    model: "claude-haiku-5-5",
    max_tokens: 4000,
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA as unknown as Record<string, unknown> } },
    system:
      `You read business phone calls for ${input.company} and decide whether each one left work for ${input.company} to do. ` +
      "A task is needed when our side promised or was asked to do something after the call: call or email back, send a quote, " +
      "check an account, schedule or dispatch a visit, fix or set up service, chase a payment, and so on. " +
      "No task when the call was fully resolved on the line, was only informational, a wrong number, a sales pitch to us, or a voicemail greeting. " +
      "Write the title and details in plain English whatever language the call was in. " +
      "Keep the details to a short summary someone can take in at a glance on a task card: who wants what, and why. Leave out step-by-step instructions. " +
      "The transcript is machine-made and can contain errors: never invent names, numbers, amounts or dates that aren't in it. " +
      `Today is ${dayIn(Date.now())} (${TIME_ZONE}); turn relative deadlines ("by Friday", "tomorrow") into a date. ` +
      "Priority: high for an outage, a safety issue, an upset customer or a same-day promise; low for nice-to-haves; otherwise medium.",
    messages: [{
      role: "user",
      content:
        `${input.direction === "in" ? "Incoming" : "Outgoing"} call, ${whenIn(input.at)}. ` +
        `Taken by ${input.taker} at ${input.company}; the other party is ${input.caller}.\n\n<transcript>\n${transcript}\n</transcript>`,
    }],
  });
  if (response.stop_reason === "refusal") throw new Error("Claude declined to read this call.");
  if (response.stop_reason === "max_tokens") throw new Error("Claude's answer was cut off.");
  const text = response.content.map((b) => (b.type === "text" ? b.text : "")).join("").trim();
  const parsed = JSON.parse(text) as Analysis;
  if (typeof parsed.follow_up !== "boolean") throw new Error("Claude's answer wasn't in the expected shape.");
  return parsed;
}

async function record(accountId: string, cdr: string, row: { status: CallTaskRun["outcome"]; task_id?: string | null; assignee?: string | null; reason?: string | null; attempts?: number }) {
  await db().from("call_tasks").upsert({
    account_id: accountId,
    cdr_id: cdr,
    status: row.status,
    task_id: row.task_id ?? null,
    assignee: row.assignee ?? null,
    reason: (row.reason ?? "").slice(0, 500) || null,
    attempts: row.attempts ?? 1,
    updated_at: new Date().toISOString(),
  }, { onConflict: "account_id,cdr_id" });
}

async function processCall(account: Account, c: CallRecord, people: Map<string, string>, attempts: number): Promise<CallTaskRun> {
  const base = { account: account.name, cdr: c.id };
  const ended = c.at + c.talkSec * 1000;
  const detail = await callDetail(account.domain, c.id, account.id);
  const lines = detail?.transcript?.lines ?? [];
  if (lines.length === 0) {
    if (Date.now() - ended > GIVE_UP_MS) {
      await record(account.id, c.id, { status: "skipped", reason: "No transcript", attempts });
      return { ...base, outcome: "skipped", detail: "no transcript" };
    }
    return { ...base, outcome: "skipped", detail: "transcript not ready" };
  }

  const ext = c.direction === "out" ? c.fromExtension : c.toExtension;
  const assignee = people.get(ext) ?? "";
  const taker = assignee || (ext ? `extension ${ext}` : "our team");
  const number = c.direction === "in" ? c.fromNumber : c.toNumber;
  const caller = [c.direction === "in" ? c.fromName : "", formatPhone(number) || number].filter(Boolean).join(", ") || "an outside caller";

  const a = await analyse({ company: account.name, taker, caller, direction: c.direction === "out" ? "out" : "in", at: c.at, lines });
  if (!a.follow_up || !a.title.trim()) {
    await record(account.id, c.id, { status: "none", reason: a.reason, attempts });
    return { ...base, outcome: "none", detail: a.reason };
  }

  const due = /^\d{4}-\d{2}-\d{2}$/.test(a.due_date) ? a.due_date : "";
  const id = `call-${c.id}`;
  const description = [
    a.details.trim(),
    "",
    `${c.direction === "in" ? "Call from" : "Call to"} ${caller}, ${whenIn(c.at)} (${minutes(c.talkSec)}), taken by ${taker}. The recording and transcript are in Activity.` +
      (assignee ? "" : " Nobody in the portal is set up on that extension, so it's unassigned."),
  ].join("\n");
  const card = {
    id,
    type: "task",
    title: a.title.trim().slice(0, 140),
    description,
    column: "backlog",
    priority: a.priority,
    assignees: assignee ? [assignee] : [],
    dueDate: due,
    dueDateTbd: !due,
    tags: ["follow-up"],
    call: { id: c.id, with: caller, at: c.at },
  };
  const { error } = await db().from("tasks").upsert({ id, account_id: account.id, due_date: due || null, data: card });
  if (error) throw error;
  await record(account.id, c.id, { status: "created", task_id: id, assignee: assignee || null, reason: a.reason, attempts });
  return { ...base, outcome: "created", detail: `${card.title} -> ${assignee || "unassigned"}` };
}

/**
 * The cron's share: what's due on every account that has it on, within
 * `budgetMs` so the minute's other jobs aren't starved.
 */
export async function runDueCallTasks(budgetMs = 25_000): Promise<CallTaskRun[]> {
  if (!summariesEnabled()) return [];
  const stopAt = Date.now() + budgetMs;
  const runs: CallTaskRun[] = [];
  for (const account of await enabledAccounts()) {
    if (Date.now() > stopAt) break;
    const sinceMs = account.since ? Date.parse(account.since) : Date.now();
    const now = Date.now();
    const calls = (await loadCalls(account.domain, 2).catch(() => [])).filter((c) => eligible(c, sinceMs, now));
    if (calls.length === 0) continue;

    const { data: seen } = await db()
      .from("call_tasks")
      .select("cdr_id, status, attempts")
      .eq("account_id", account.id)
      .in("cdr_id", calls.map((c) => c.id));
    const done = new Map((seen ?? []).map((r) => [String(r.cdr_id), { status: String(r.status), attempts: Number(r.attempts) || 1 }]));
    const todo = calls
      .filter((c) => { const s = done.get(c.id); return !s || (s.status === "error" && s.attempts < MAX_ATTEMPTS); })
      .sort((x, y) => x.at - y.at);
    if (todo.length === 0) continue;

    const people = await peopleByExtension(account);
    for (const c of todo) {
      if (Date.now() > stopAt) break;
      const attempts = (done.get(c.id)?.attempts ?? 0) + 1;
      try {
        runs.push(await processCall(account, c, people, attempts));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        await record(account.id, c.id, { status: "error", reason: message, attempts }).catch(() => {});
        runs.push({ account: account.name, cdr: c.id, outcome: "error", detail: message });
      }
    }
  }
  return runs;
}

/** What call -> task did with one call, for the call's detail panel. */
export async function callTaskFor(accountId: string, cdr: string): Promise<{ status: string; title: string; assignee: string; reason: string } | null> {
  const { data, error } = await db()
    .from("call_tasks")
    .select("status, task_id, assignee, reason")
    .eq("account_id", accountId)
    .eq("cdr_id", cdr)
    .maybeSingle();
  if (error || !data) return null;
  let title = "";
  if (data.task_id) {
    const { data: task } = await db().from("tasks").select("data").eq("account_id", accountId).eq("id", data.task_id).maybeSingle();
    title = String((task?.data as { title?: string } | null)?.title ?? "");
    // Deleted from the board since: say nothing about a task that's gone.
    if (!task) return { status: "removed", title: "", assignee: "", reason: "" };
  }
  return { status: String(data.status), title, assignee: String(data.assignee ?? ""), reason: String(data.reason ?? "") };
}
