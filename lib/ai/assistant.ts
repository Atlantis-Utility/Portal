import "server-only";
import { aiAbilitiesOf, toolAllowed } from "@/lib/ai/abilities";
import { audienceOf, inReach, type Audience } from "@/lib/ai/audience";
import Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "node:crypto";
import { createServiceRoleClient } from "@/lib/supabase/server";
import type { Caller } from "@/lib/tenancy";
import { facts, study } from "@/lib/pbx/study";
import { snapshot } from "@/lib/snapshots";
import type { KanbanCard } from "@/components/tasks/AddTaskDrawer";

/**
 * The portal's assistant: one chat, typed or spoken, on every page here and
 * in the ERP (app/api/ai/*, components/assistant/).
 *
 * The model only ever READS: every lookup goes through the same API routes
 * the pages use, sent with the asker's own sign-in (their cookie, or the
 * ERP's service door acting as them), so it can see exactly what they can
 * and nothing more. Anything that changes something - a task, a text, a
 * contact, a phone-system change - comes back as a proposal the person has
 * to press "Do it" on (lib/ai/act.ts), and phone-system changes go on to the
 * phone-system assistant's own plan, approve and check (lib/pbx/assistant.ts).
 */

export const aiEnabled = () => Boolean(process.env.ANTHROPIC_API_KEY);

/** Switched on for this account in Settings (accounts.ai_assistant), and the AI key is set. */
export async function assistantOn(accountId: string): Promise<boolean> {
  if (!aiEnabled()) return false;
  const { data, error } = await createServiceRoleClient().from("accounts").select("ai_assistant").eq("id", accountId).maybeSingle();
  return !error && Boolean((data as { ai_assistant?: boolean } | null)?.ai_assistant);
}

export type ProposalKind = "task" | "task_update" | "meeting" | "text" | "contact" | "phone_change";

export interface Proposal {
  id: string;
  kind: ProposalKind;
  title: string;
  lines: string[];
  input: Record<string, unknown>;
}

export interface Turn { role: "user" | "assistant"; content: string }

/** How lookups reach the portal's own routes as the person asking. */
export interface Reach { origin: string; headers: Record<string, string> }

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const digits = (v: unknown) => s(v).replace(/\D/g, "");
const db = () => createServiceRoleClient();
const TZ = "America/Los_Angeles";

// Who we are talking to decides which tools exist at all: lib/ai/audience.ts.
// `staff` is kept as a local name for readability inside the prompt and the
// three tools that read across customers.

function nowText(): string {
  return new Date().toLocaleString("en-US", { timeZone: TZ, weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function todayIso(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

async function get(reach: Reach, path: string): Promise<unknown> {
  const res = await fetch(new URL(path, reach.origin), { headers: reach.headers, cache: "no-store" });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(s((body as Raw).error) || `That lookup failed (${res.status}).`);
  return body;
}

const has = (hay: unknown[], q: string) => {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const text = hay.map(s).join(" ").toLowerCase();
  const num = digits(q);
  return words.every((w) => text.includes(w)) || (num.length >= 4 && hay.some((h) => digits(h).includes(num)));
};

// ── Who can see a task: the same rule as the tasks table's policies ──
function canSeeTask(me: Caller, card: KanbanCard): boolean {
  if (me.isAdmin) return true;
  if (card.createdBy && card.createdBy === me.employeeId) return true;
  if ((card.assignees ?? []).includes(me.name)) return true;
  if (card.visibility === "company") return true;
  return card.visibility === "selected" && (card.sharedWith ?? []).includes(me.name);
}

export async function visibleTask(me: Caller, id: string): Promise<KanbanCard | null> {
  const { data } = await db().from("tasks").select("id, data").eq("account_id", me.account.id).eq("id", id).maybeSingle();
  if (!data) return null;
  const card = { ...(data.data as KanbanCard), id: String(data.id) };
  return canSeeTask(me, card) ? card : null;
}

async function teamNames(accountId: string): Promise<string[]> {
  const { data } = await db().from("employees").select("name").eq("account_id", accountId);
  return (data ?? []).map((r) => s(r.name)).filter(Boolean);
}

// ── Tools ──

// Reach is decided by name in lib/ai/audience.ts, not by a flag here: a
// flag has to be remembered, and the one time it is forgotten the tool is
// live for every customer account.
interface Tool { name: string; description: string; input_schema: Raw }

const str = (description: string) => ({ type: "string", description });

const TOOLS: Tool[] = [
  { name: "search_tasks", description: "Find tasks and portal meetings on the Tasks board that the person can see. Leave query empty to list open ones.", input_schema: { type: "object", properties: { query: str("Words or a name to look for, optional."), include_done: { type: "boolean" } } } },
  { name: "list_team", description: "The people on this account with their phone extensions (for assigning tasks, or texting a colleague by extension).", input_schema: { type: "object", properties: {} } },
  { name: "calendar", description: "The person's Outlook meetings and portal meetings between two dates (YYYY-MM-DD, inclusive).", input_schema: { type: "object", properties: { from: str("YYYY-MM-DD"), to: str("YYYY-MM-DD") }, required: ["from", "to"] } },
  { name: "search_contacts", description: "Look up contacts by name, company, number or email.", input_schema: { type: "object", properties: { query: str("Name, company, number or email.") }, required: ["query"] } },
  { name: "search_messages", description: "Find text conversations by contact name, number or words in the messages. Also returns which of our numbers can send.", input_schema: { type: "object", properties: { query: str("Name, number or words; empty lists the latest."), unread_only: { type: "boolean" } } } },
  { name: "read_conversation", description: "Read the latest messages of one text conversation found with search_messages.", input_schema: { type: "object", properties: { session_id: str("The conversation's session_id."), mailbox: str("The conversation's mailbox, from search_messages.") }, required: ["session_id", "mailbox"] } },
  { name: "recent_calls", description: "Calls and voicemails from the last 7 days that the person can see, optionally filtered by a name or number.", input_schema: { type: "object", properties: { query: str("Name or number, optional."), missed_only: { type: "boolean" } } } },
  { name: "search_invoices", description: "Invoices the person can see on the Billing page, newest first: number, customer, status (paid, open, overdue, void), amounts and dates. Read only.", input_schema: { type: "object", properties: { query: str("Customer name, invoice number or status, optional."), unpaid_only: { type: "boolean" } } } },
  { name: "list_customers", description: "Atlantis's customers (accounts) with their ids, for phone-system work.", input_schema: { type: "object", properties: { query: str("Part of the name, optional.") } } },
  { name: "phone_system_overview", description: "Read-only summary of one customer's phone system: numbers and where they go, schedules (hours), menus and their keys and greetings, queues, people, plus changes recorded through the portal and when each is put back automatically (with the setup from before the change). read_at says when it was read; if that is more than 10 minutes ago, say so in the answer.", input_schema: { type: "object", properties: { customer_id: str("Account id from list_customers.") }, required: ["customer_id"] } },

  { name: "propose_task", description: "Propose a new task. The person confirms before it's created.", input_schema: { type: "object", properties: { title: str("Short title."), description: str("Details, optional."), due_date: str("YYYY-MM-DD, optional."), priority: { type: "string", enum: ["high", "medium", "low"] }, assignees: { type: "array", items: { type: "string" }, description: "Exact names from list_team. Default: the person asking." }, visibility: { type: "string", enum: ["personal", "company"] } }, required: ["title"] } },
  { name: "propose_task_update", description: "Propose changing an existing task (found with search_tasks): move it, rename it, change due date, priority or who it's assigned to. column 'done' closes it.", input_schema: { type: "object", properties: { task_id: str("The task's id."), title: str("New title, optional."), column: { type: "string", enum: ["backlog", "in-progress", "review", "done"] }, due_date: str("YYYY-MM-DD, optional."), priority: { type: "string", enum: ["high", "medium", "low"] }, assignees: { type: "array", items: { type: "string" } } }, required: ["task_id"] } },
  { name: "propose_meeting", description: "Propose a meeting on the portal calendar (not Outlook).", input_schema: { type: "object", properties: { title: str("Title."), date: str("YYYY-MM-DD"), time: str("HH:MM, 24-hour"), duration_minutes: { type: "number" }, url: str("Meeting link, optional."), attendees: { type: "array", items: { type: "string" }, description: "Exact names from list_team." } }, required: ["title", "date", "time"] } },
  { name: "propose_text", description: "Propose sending a text message. 'to' is a 10-digit number (or several, comma separated, for a group) or a colleague's extension. Look the number up first when they name a person.", input_schema: { type: "object", properties: { to: str("Number(s) or extension."), to_name: str("Who it's for, for the summary."), text: str("The message, exactly as it will be sent."), from_number: str("Which of our numbers to send from (from search_messages); optional.") }, required: ["to", "text"] } },
  { name: "propose_contact", description: "Propose adding a contact. personal = the person's own book, company = everyone's.", input_schema: { type: "object", properties: { first_name: str(""), last_name: str(""), cell_phone: str(""), work_phone: str(""), email: str(""), company: str(""), visibility: { type: "string", enum: ["personal", "company"] } }, required: ["first_name", "last_name"] } },
  { name: "propose_phone_change", description: "Hand a phone-system change for one customer (hours, holiday closures, greetings, where a number rings) to the phone-system assistant. It studies the system and makes a plan the person approves; nothing changes until then. Write the request in full: what, when it starts, when it ends.", input_schema: { type: "object", properties: { customer_id: str("Account id from list_customers."), customer_name: str(""), request: str("The change, in plain words, with dates and times.") }, required: ["customer_id", "request"] } },
];

function systemPrompt(me: Caller, staff: boolean, where: string): string {
  return `You are the assistant inside Atlantis Utility's portal${where === "erp" ? " (used here from the ERP)" : ""}. Atlantis is a phone, internet and IT provider in Ventura County, California.
${staff
  ? `You are working for Atlantis itself, with ${me.name} (${me.isAdmin ? "an administrator" : "a team member"}). Your job is Atlantis's own work, across the whole book of customers.`
  : `You are working for ${me.account.name}, a customer of Atlantis, with ${me.name} (${me.isAdmin ? "an administrator" : "a team member"}) of that company. Everything you can see belongs to ${me.account.name}. You have no view of Atlantis's other customers and must not imply otherwise; if asked about one, say you can only work on this account.`}
Now: ${nowText()} (${TZ}). Today is ${todayIso()}.

How to work:
- Use the lookup tools to find facts before answering; never guess names, numbers, ids or dates.
- This is one continuing conversation. Earlier replies may end with <looked_up> notes: what you found then (people, numbers, ids, dates). Use them to follow on ("him", "that call", "the day after", "do the same for…") without asking again, and keep the same customer, person or subject unless they change it. Look again only when something may have changed since, or the notes don't cover it.
- You can't change anything yourself. To do something, call a propose_* tool: the person sees exactly what will happen and presses "Do it". After proposing, say briefly what you've set up for them to confirm; never say it's done.
- Propose only what they asked for. If something essential is missing (who, when, what to say), ask one short question instead of guessing.
- Texts: write the message exactly as it should arrive, in the person's voice, no signature unless asked.
- Relative dates ("tomorrow", "next Friday") are in ${TZ}.
- Write like a capable professional colleague: courteous, direct, no filler, no exclamation marks, no emoji, no headings.
- Lead with the answer at a high level: one to three sentences the person can act on (the outcome, the key number or date, what needs their attention). Don't walk through how you found it.
- If there's more worth knowing (the full list, the breakdown, times, caveats), put it after a line containing only "---". The panel shows everything above that line and folds the rest behind "Show details". Leave the divider out when the short answer is the whole answer.
- Use "- " lists only when listing several things (usually in the details), and **bold** sparingly.
- To text a colleague, use their extension from list_team.
- Never mention the companies behind the portal (the phone system's vendor, the AI provider, the fax service): say "the phone system", "AI features", "the fax service".
${staff ? "- Phone-system changes for customers go through propose_phone_change; use list_customers to get the customer's id and phone_system_overview to answer questions about their setup." : "- Phone-system changes for customers are for Atlantis administrators only; say so if asked."}`;
}

async function runTool(name: string, input: Raw, me: Caller, reach: Reach, proposals: Proposal[], audience: Audience): Promise<unknown> {
  const staff = audience === "internal";
  // Checked again here, not only when the tool list was built. A model can
  // name a tool it was never offered, and this is the call that would run it.
  if (!inReach(name, audience, me.isAdmin)) return "That isn't something this assistant can do.";
  if (!toolAllowed(name, aiAbilitiesOf(me.record.aiAccess))) return "That isn't switched on for this person's AI assistant. An administrator can turn it on in their profile.";
  switch (name) {
    case "search_tasks": {
      const { data } = await db().from("tasks").select("id, data").eq("account_id", me.account.id);
      const q = s(input.query).trim();
      const rows = (data ?? [])
        .map((r) => ({ ...(r.data as KanbanCard), id: String(r.id) }))
        .filter((c) => canSeeTask(me, c))
        .filter((c) => input.include_done || c.column !== "done")
        .filter((c) => !q || has([c.title, c.description, ...(c.assignees ?? []), ...(c.tags ?? []), c.company], q))
        .sort((a, b) => s(a.dueDate || "9999").localeCompare(s(b.dueDate || "9999")))
        .slice(0, 25);
      return rows.map((c) => ({ id: c.id, type: c.type, title: c.title, status: c.column, priority: c.priority, due: c.dueDate || null, assignees: c.assignees, meeting: c.type === "meeting" ? { date: c.meetingDate, time: c.meetingTime } : undefined, description: s(c.description).slice(0, 200) || undefined }));
    }
    case "list_team": {
      const [{ data: people }, { data: exts }] = await Promise.all([
        db().from("employees").select("name, email").eq("account_id", me.account.id),
        db().from("phone_extensions").select("email, extension").eq("account_id", me.account.id),
      ]);
      const extOf = new Map((exts ?? []).map((x) => [s(x.email).toLowerCase(), s(x.extension)]));
      return (people ?? []).filter((p) => s(p.name)).map((p) => ({ name: s(p.name), extension: extOf.get(s(p.email).toLowerCase()) || undefined }));
    }
    case "calendar": {
      const from = s(input.from) || todayIso(), to = s(input.to) || from;
      const out: Raw = {};
      if (reach.headers.cookie) {
        try {
          const ev = (await get(reach, `/api/outlook-calendar/events?timeMin=${encodeURIComponent(`${from}T00:00:00-08:00`)}&timeMax=${encodeURIComponent(`${to}T23:59:59-08:00`)}`)) as { events?: Raw[] };
          out.outlook = (ev.events ?? []).slice(0, 40).map((e) => ({ title: e.title, start: e.start, end: e.end, all_day: e.isAllDay, location: e.location || undefined, online: Boolean(e.onlineJoinUrl) }));
        } catch { out.outlook = "Outlook isn't connected for this person."; }
      } else out.outlook = "Outlook isn't available from here.";
      const { data } = await db().from("tasks").select("id, data").eq("account_id", me.account.id);
      out.portal_meetings = (data ?? []).map((r) => ({ ...(r.data as KanbanCard), id: String(r.id) }))
        .filter((c) => c.type === "meeting" && canSeeTask(me, c) && s(c.meetingDate) >= from && s(c.meetingDate) <= to)
        .map((c) => ({ id: c.id, title: c.title, date: c.meetingDate, time: c.meetingTime, minutes: c.duration, attendees: c.assignees }));
      return out;
    }
    case "search_contacts": {
      const all = (await get(reach, "/api/ringlogix/contacts")) as Raw[];
      const q = s(input.query);
      return (Array.isArray(all) ? all : []).filter((c) => has([c.first_name, c.last_name, c.company, c.email, c.cell_phone, c.work_phone, c.home_phone], q)).slice(0, 15)
        .map((c) => ({ name: `${s(c.first_name)} ${s(c.last_name)}`.trim(), company: c.company || undefined, cell: c.cell_phone || undefined, work: c.work_phone || undefined, home: c.home_phone || undefined, email: c.email || undefined, book: c.user === "*" ? "company" : `ext ${s(c.user)}` }));
    }
    case "search_messages": {
      const data = (await get(reach, "/api/ringlogix/messages")) as { conversations?: Raw[]; senders?: Array<{ number: string }>; contacts?: Record<string, { name: string }> };
      const q = s(input.query).trim();
      let hits = new Set<string>();
      if (q.length >= 2) {
        try { hits = new Set(Object.keys(((await get(reach, `/api/ringlogix/messages/search?q=${encodeURIComponent(q)}`)) as { hits?: Raw }).hits ?? {})); } catch { /* names and numbers still match */ }
      }
      const book = data.contacts ?? {};
      const convs = (data.conversations ?? []).filter((c) => (!input.unread_only || c.unread) && (!q || hits.has(s(c.sessionId)) || has([c.name, c.remote, book[digits(c.remote).slice(-10)]?.name, c.lastMessage], q))).slice(0, 15);
      return {
        our_numbers: (data.senders ?? []).map((x) => x.number),
        conversations: convs.map((c) => ({ session_id: c.sessionId, with: s(c.name) || book[digits(c.remote).slice(-10)]?.name || s(c.remote), number: c.remote, last_message: s(c.lastMessage).slice(0, 160), mailbox: c.user, when: c.lastAt ? new Date(Number(c.lastAt)).toLocaleString("en-US", { timeZone: TZ }) : undefined, unread: Boolean(c.unread), channel: c.channel || "sms" })),
      };
    }
    case "read_conversation": {
      const id = s(input.session_id);
      const data = (await get(reach, `/api/ringlogix/messages/thread?session=${encodeURIComponent(id)}&user=${encodeURIComponent(s(input.mailbox))}`)) as { messages?: Raw[] };
      return (data.messages ?? []).slice(-30).map((m) => ({ when: new Date(Number(m.at)).toLocaleString("en-US", { timeZone: TZ }), from: m.direction === "out" ? `us (${s(m.fromName) || "our team"})` : s(m.fromName) || "them", text: s(m.text).slice(0, 500) }));
    }
    case "search_invoices": {
      const data = (await get(reach, "/api/billing")) as { configured?: boolean; invoices?: Raw[] };
      if (data.configured === false) return "Billing isn't set up yet.";
      const q = s(input.query).trim();
      const money = (cents: unknown, cur: unknown) => `${(Number(cents) / 100).toLocaleString("en-US", { style: "currency", currency: s(cur || "usd").toUpperCase() })}`;
      const when = (ms: unknown) => (ms ? new Date(Number(ms) * (Number(ms) < 1e12 ? 1000 : 1)).toLocaleDateString("en-US", { timeZone: TZ }) : undefined);
      const rows = (data.invoices ?? [])
        .filter((i) => !input.unpaid_only || ["open", "overdue", "uncollectible"].includes(s(i.status)))
        .filter((i) => !q || has([i.number, i.accountName, i.status, i.customerEmail, i.memo], q))
        .slice(0, 25);
      return rows.map((i) => ({ number: i.number, customer: i.accountName, status: i.status, total: money(i.total, i.currency), still_owed: money(i.amountRemaining, i.currency), created: when(i.createdAt), due: when(i.dueAt), paid: when(i.paidAt), lines: (Array.isArray(i.lines) ? i.lines : []).slice(0, 6).map((l) => s((l as Raw).description)) }));
    }
    case "recent_calls": {
      const data = (await get(reach, "/api/inbox")) as { calls?: Raw[]; voicemails?: Raw[]; scope?: string };
      const q = s(input.query).trim();
      const calls = (data.calls ?? []).filter((c) => !c.featureCode && (!input.missed_only || (!c.answered && s(c.direction) === "in")) && (!q || has([c.fromName, c.fromNumber, c.toNumber, c.fromExtension, c.toExtension], q))).slice(0, 25);
      const vms = (data.voicemails ?? []).filter((v) => !q || has([v.fromName, v.fromNumber, v.fromExtension], q)).slice(0, 10);
      return {
        scope: data.scope === "all" ? "every extension" : "your extension only",
        calls: calls.map((c) => ({ at: new Date(Number(c.at)).toLocaleString("en-US", { timeZone: TZ }), direction: c.direction, from: [c.fromName, c.fromNumber || c.fromExtension].filter(Boolean).join(" "), to: c.toExtension ? `ext ${c.toExtension}` : c.toNumber, answered: c.answered, voicemail: c.voicemail, seconds: c.talkSec })),
        voicemails: vms.map((v) => ({ from: [v.fromName, v.fromNumber || v.fromExtension].filter(Boolean).join(" "), at: new Date(Number(v.at)).toLocaleString("en-US", { timeZone: TZ }), seconds: v.durationSec, mailbox: v.user, transcript: s(v.transcription).slice(0, 300) || undefined })),
      };
    }
    case "list_customers": {
      if (!staff) return "Only Atlantis administrators can work on customers' phone systems.";
      const { data } = await db().from("accounts").select("id, name, domain, status").order("name");
      const q = s(input.query).trim();
      return (data ?? []).filter((a) => !q || has([a.name, a.domain], q)).slice(0, 300).map((a) => ({ id: a.id, name: a.name, status: a.status }));
    }
    case "phone_system_overview": {
      if (!staff) return "Only Atlantis administrators can read customers' phone systems.";
      const { data: acct } = await db().from("accounts").select("name, domain").eq("id", s(input.customer_id)).maybeSingle();
      if (!acct?.domain) return "No customer with that id.";
      // A saved overview answers at once (it's dropped whenever the portal
      // changes this customer's phone system); a fresh one loads behind it.
      const [{ data: st, at: asOf }, { data: jobs }] = await Promise.all([
        snapshot(s(input.customer_id), "overview", { freshMs: 5 * 60_000, staleMs: 6 * 60 * 60_000 }, () => study(String(acct.domain), { calls: false })),
        db().from("pbx_jobs").select("id, title, status, request, flow_before, flow_after, start_at, revert_by, reverted_at, created_at").eq("account_id", s(input.customer_id)).in("status", ["planned", "approved", "running", "done", "failed"]).order("created_at", { ascending: false }).limit(10),
      ]);
      return {
        customer: acct.name,
        read_at: new Date(asOf).toLocaleString("en-US", { timeZone: TZ }),
        facts: Object.fromEntries([...facts(st)].slice(0, 400)),
        // Changes made through the portal, with when each is put back by itself.
        recorded_changes: (jobs ?? []).map((j) => ({ title: j.title, status: j.status, request: j.request, calls_before: j.flow_before, calls_during: j.flow_after, starts: j.start_at, put_back_automatically_at: j.revert_by && !j.reverted_at ? j.revert_by : null, put_back_at: j.reverted_at })),
      };
    }

    case "propose_task": {
      const team = await teamNames(me.account.id);
      const assignees = (Array.isArray(input.assignees) ? input.assignees.map(s) : []).filter((n) => team.includes(n));
      const p: Proposal = {
        id: randomUUID(), kind: "task", title: `New task: ${s(input.title)}`,
        lines: [
          s(input.description) && `Details: ${s(input.description)}`,
          `Due: ${s(input.due_date) || "no date"}`,
          `Priority: ${s(input.priority) || "medium"}`,
          `Assigned to: ${(assignees.length ? assignees : [me.name]).join(", ")}`,
          `Who can see it: ${input.visibility === "company" ? "everyone" : "you and the people assigned"}`,
        ].filter(Boolean) as string[],
        input: { title: s(input.title), description: s(input.description), due_date: s(input.due_date), priority: s(input.priority) || "medium", assignees: assignees.length ? assignees : [me.name], visibility: input.visibility === "company" ? "company" : "personal" },
      };
      proposals.push(p);
      return "Shown to the person to confirm.";
    }
    case "propose_task_update": {
      const card = await visibleTask(me, s(input.task_id));
      if (!card) return "No task with that id that this person can see.";
      const lines: string[] = [];
      if (input.title) lines.push(`Title: ${card.title} → ${s(input.title)}`);
      if (input.column) lines.push(`Status: ${card.column} → ${s(input.column)}`);
      if (input.due_date) lines.push(`Due: ${card.dueDate || "none"} → ${s(input.due_date)}`);
      if (input.priority) lines.push(`Priority: ${card.priority} → ${s(input.priority)}`);
      if (Array.isArray(input.assignees)) lines.push(`Assigned to: ${input.assignees.map(s).join(", ") || "nobody"}`);
      if (!lines.length) return "Nothing to change was given.";
      proposals.push({ id: randomUUID(), kind: "task_update", title: input.column === "done" ? `Close task: ${card.title}` : `Update task: ${card.title}`, lines, input: { ...input, task_id: card.id } });
      return "Shown to the person to confirm.";
    }
    case "propose_meeting": {
      const team = await teamNames(me.account.id);
      const attendees = (Array.isArray(input.attendees) ? input.attendees.map(s) : []).filter((n) => team.includes(n));
      const mins = Number(input.duration_minutes) || 30;
      proposals.push({
        id: randomUUID(), kind: "meeting", title: `New meeting: ${s(input.title)}`,
        lines: [`When: ${s(input.date)} at ${s(input.time)} (${mins} min)`, `With: ${(attendees.length ? attendees : [me.name]).join(", ")}`, s(input.url) && `Link: ${s(input.url)}`, "On the portal calendar, not in Outlook"].filter(Boolean) as string[],
        input: { title: s(input.title), date: s(input.date), time: s(input.time), duration: mins, url: s(input.url), attendees: attendees.length ? attendees : [me.name] },
      });
      return "Shown to the person to confirm.";
    }
    case "propose_text": {
      const to = s(input.to).split(/[,;\s]+/).map(digits).filter(Boolean);
      if (!to.length) return "No number to send to.";
      const bad = to.filter((n) => n.length > 6 && !(n.length === 10 || (n.length === 11 && n.startsWith("1"))));
      if (bad.length) return `Not a valid number: ${bad.join(", ")}. Ask for the full 10-digit number.`;
      const text = s(input.text).trim();
      if (!text) return "No message text.";
      proposals.push({
        id: randomUUID(), kind: "text", title: `Text ${s(input.to_name) || to.join(", ")}`,
        lines: [`To: ${[s(input.to_name), to.join(", ")].filter(Boolean).join(" · ")}`, digits(input.from_number) && `From: ${digits(input.from_number)}`, `Message: “${text}”`].filter(Boolean) as string[],
        input: { to: to.join(","), text, from_number: digits(input.from_number) },
      });
      return "Shown to the person to confirm.";
    }
    case "propose_contact": {
      const name = `${s(input.first_name)} ${s(input.last_name)}`.trim();
      if (!s(input.first_name) || !s(input.last_name)) return "First and last name are both needed.";
      proposals.push({
        id: randomUUID(), kind: "contact", title: `New contact: ${name}`,
        lines: [s(input.company) && `Company: ${s(input.company)}`, s(input.cell_phone) && `Mobile: ${s(input.cell_phone)}`, s(input.work_phone) && `Work: ${s(input.work_phone)}`, s(input.email) && `Email: ${s(input.email)}`, `Who can see it: ${input.visibility === "company" ? "everyone, on every phone" : "just you"}`].filter(Boolean) as string[],
        input: { first_name: s(input.first_name), last_name: s(input.last_name), company: s(input.company), cell_phone: digits(input.cell_phone), work_phone: digits(input.work_phone), email: s(input.email), visibility: input.visibility === "company" ? "company" : "personal" },
      });
      return "Shown to the person to confirm.";
    }
    case "propose_phone_change": {
      if (!staff) return "Only Atlantis administrators can change customers' phone systems.";
      const { data: acct } = await db().from("accounts").select("id, name").eq("id", s(input.customer_id)).maybeSingle();
      if (!acct) return "No customer with that id.";
      proposals.push({
        id: randomUUID(), kind: "phone_change", title: `Phone system: ${acct.name}`,
        lines: [`Request: ${s(input.request)}`, "Next: the phone-system assistant studies their setup and shows a plan. Nothing changes until you approve that plan."],
        input: { customer_id: acct.id, customer_name: acct.name, request: s(input.request) },
      });
      return "Shown to the person to confirm.";
    }
  }
  return `Unknown tool ${name}.`;
}

/** What a turn looked up, kept short, so the next question can follow on from it. */
function noteOf(name: string, input: Raw, out: unknown): string {
  const args = Object.entries(input).filter(([, v]) => v !== "" && v !== null && v !== undefined).map(([k, v]) => `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ");
  const found = typeof out === "string" ? out : JSON.stringify(out);
  return `${name}(${args}) -> ${found.length > 1800 ? found.slice(0, 1800) + "…" : found}`;
}

export async function chat(me: Caller, reach: Reach, turns: Turn[], where: "portal" | "erp"): Promise<{ reply: string; proposals: Proposal[]; context: string }> {
  const audience = audienceOf(me);
  const staff = audience === "internal";
  const abilities = aiAbilitiesOf(me.record.aiAccess);
  const tools: Anthropic.Tool[] = TOOLS.filter((t) => inReach(t.name, audience, me.isAdmin) && toolAllowed(t.name, abilities)).map(({ name, description, input_schema }) => ({ name, description, input_schema }) as Anthropic.Tool);
  // The tools and instructions are the same on every round of a turn: cache them.
  tools[tools.length - 1] = { ...tools[tools.length - 1], cache_control: { type: "ephemeral" } };
  const messages: Anthropic.MessageParam[] = turns
    .filter((t) => t.content.trim())
    .slice(-20)
    .map((t) => ({ role: t.role, content: t.content.slice(0, 14000) }));
  while (messages.length && messages[0].role !== "user") messages.shift();
  if (!messages.length) return { reply: "What would you like me to do?", proposals: [], context: "" };

  const client = new Anthropic();
  const proposals: Proposal[] = [];
  const notes: string[] = [];
  const context = () => notes.join("\n").slice(0, 8000);
  const system = systemPrompt(me, staff, where);
  for (let round = 0; round < 10; round++) {
    const t0 = Date.now();
    const msg = await client.messages.stream({
      // Every tool here reads; the one that writes only drafts a proposal a
      // person approves. So the cost of being wrong is a wrong answer, not a
      // changed phone system, and this is the highest-volume path we have.
      // The planner in lib/pbx/assistant.ts is the one that stays on Opus.
      model: "claude-sonnet-5-5",
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
      tools,
      messages,
    } as Parameters<typeof client.messages.stream>[0]).finalMessage();
    const t1 = Date.now();
    if (msg.stop_reason === "refusal") return { reply: "I can't help with that one.", proposals, context: context() };
    const uses = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use");
    // Notes it writes for itself in the <looked_up> form stay out of sight and travel with the thread.
    const raw = msg.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    for (const m of raw.matchAll(/<looked_up>\s*([\s\S]*?)\s*<\/looked_up>/g)) notes.push(m[1]);
    const text = raw.replace(/<looked_up>[\s\S]*?(<\/looked_up>|$)/g, "").trim();
    if (msg.stop_reason !== "tool_use" || !uses.length) console.info(`[ai] final round ${round + 1}: model ${t1 - t0}ms, in ${msg.usage.input_tokens} cached ${msg.usage.cache_read_input_tokens ?? 0} out ${msg.usage.output_tokens}`);
    if (msg.stop_reason !== "tool_use" || !uses.length) return { reply: text || (proposals.length ? "Here's what I've set up. Check it and press Do it." : "Done looking."), proposals, context: context() };
    messages.push({ role: "assistant", content: msg.content as Anthropic.ContentBlockParam[] });
    // Lookups asked for together run side by side.
    const results: Anthropic.ToolResultBlockParam[] = await Promise.all(uses.map(async (u) => {
      let out: unknown;
      let isError = false;
      try { out = await runTool(u.name, (u.input ?? {}) as Raw, me, reach, proposals, audience); } catch (e) { out = e instanceof Error ? e.message : "That didn't work."; isError = true; }
      if (!u.name.startsWith("propose_")) notes.push(noteOf(u.name, (u.input ?? {}) as Raw, isError ? `error: ${out}` : out));
      return { type: "tool_result" as const, tool_use_id: u.id, content: typeof out === "string" ? out : JSON.stringify(out).slice(0, 60000), is_error: isError };
    }));
    messages.push({ role: "user", content: results });
    console.info(`[ai] round ${round + 1}: model ${t1 - t0}ms, tools ${Date.now() - t1}ms (${uses.map((u) => u.name).join(", ")}), in ${msg.usage.input_tokens} cached ${msg.usage.cache_read_input_tokens ?? 0} out ${msg.usage.output_tokens}`);
  }
  return { reply: "That took more steps than I can take in one go. Could you narrow it down?", proposals, context: context() };
}
