import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { actionAllowed, aiAbilitiesOf } from "@/lib/ai/abilities";
import type { Caller } from "@/lib/tenancy";
import { approveJob, discardJob, listJobs, planJob, revisePlan } from "@/lib/pbx/assistant";
import { PbxError, requireSystem } from "@/lib/pbx/guard";
import type { KanbanCard, MeetingPlatform } from "@/components/tasks/AddTaskDrawer";
import { visibleTask, type ProposalKind, type Reach } from "./assistant";

/**
 * "Do it" on one of the assistant's proposals (lib/ai/assistant.ts). Each
 * kind goes through the same rules as doing it by hand: texts and contacts
 * through their own API routes as the person, tasks under the tasks table's
 * rules, and phone-system changes through the phone-system assistant's
 * plan, then a separate approve.
 */

export type ActKind = ProposalKind | "phone_approve" | "phone_discard" | "phone_revise";

export interface ActResult { ok: boolean; message: string; job?: Record<string, unknown> }

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const db = () => createServiceRoleClient();
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

async function post(reach: Reach, path: string, body: unknown): Promise<{ status: number; data: Raw }> {
  const res = await fetch(new URL(path, reach.origin), {
    method: "POST",
    headers: { ...reach.headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as Raw };
}

function platformOf(url: string): MeetingPlatform | undefined {
  if (/zoom\.us/i.test(url)) return "zoom";
  if (/meet\.google/i.test(url)) return "meet";
  if (/teams\.(microsoft|live)/i.test(url)) return "teams";
  if (/webex/i.test(url)) return "webex";
  return undefined;
}

async function jobView(accountId: string, id: number): Promise<Raw | undefined> {
  const { jobs } = await listJobs(accountId);
  return (jobs as Raw[]).find((j) => Number(j.id) === id);
}

export async function act(me: Caller, reach: Reach, kind: ActKind, input: Raw): Promise<ActResult> {
  if (!actionAllowed(kind, aiAbilitiesOf(me.record.aiAccess))) {
    return { ok: false, message: "That isn't switched on for your AI assistant. An administrator can turn it on in your profile." };
  }
  switch (kind) {
    case "task":
    case "meeting": {
      const meeting = kind === "meeting";
      const title = s(input.title).trim().slice(0, 200);
      if (!title) return { ok: false, message: "The task needs a title." };
      const due = meeting ? s(input.date) : s(input.due_date);
      const url = s(input.url);
      const card: KanbanCard = {
        id: `t-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: meeting ? "meeting" : "task",
        title,
        description: s(input.description).slice(0, 4000),
        column: "backlog",
        priority: (["high", "medium", "low"].includes(s(input.priority)) ? s(input.priority) : "medium") as KanbanCard["priority"],
        assignees: (Array.isArray(input.assignees) ? input.assignees : Array.isArray(input.attendees) ? input.attendees : [me.name]).map(s).filter(Boolean),
        dueDate: isDate(due) ? due : "",
        dueDateTbd: !isDate(due),
        tags: [],
        createdBy: me.employeeId,
        visibility: input.visibility === "company" ? "company" : "personal",
        ...(meeting ? { meetingDate: due, meetingTime: s(input.time), duration: Number(input.duration) || 30, meetingUrl: url || undefined, platform: url ? platformOf(url) : "in-person" } : {}),
      };
      if (meeting && (!isDate(due) || !/^\d{1,2}:\d{2}$/.test(s(input.time)))) return { ok: false, message: "The meeting needs a date and a time." };
      const { error } = await db().from("tasks").insert({ id: card.id, account_id: me.account.id, due_date: card.dueDate || null, data: card });
      if (error) return { ok: false, message: "Couldn't save it. Try again." };
      return { ok: true, message: meeting ? `Added “${title}” to the calendar.` : `Added the task “${title}”.` };
    }
    case "task_update": {
      const card = await visibleTask(me, s(input.task_id));
      if (!card) return { ok: false, message: "That task is gone, or you can't see it." };
      const next: KanbanCard = { ...card };
      if (input.title) next.title = s(input.title).slice(0, 200);
      if (input.column && ["backlog", "in-progress", "review", "done"].includes(s(input.column)) && input.column !== card.column) {
        next.column = s(input.column) as KanbanCard["column"];
        next.columnSetAt = new Date().toISOString();
      }
      if (input.due_date && isDate(s(input.due_date))) { next.dueDate = s(input.due_date); next.dueDateTbd = false; }
      if (input.priority && ["high", "medium", "low"].includes(s(input.priority))) next.priority = s(input.priority) as KanbanCard["priority"];
      if (Array.isArray(input.assignees)) next.assignees = input.assignees.map(s).filter(Boolean);
      const { id, ...data } = next;
      const { error } = await db().from("tasks").update({ due_date: next.dueDate || null, data: { ...data, id } }).eq("account_id", me.account.id).eq("id", id);
      if (error) return { ok: false, message: "Couldn't save it. Try again." };
      return { ok: true, message: next.column === "done" && card.column !== "done" ? `Closed “${next.title}”.` : `Updated “${next.title}”.` };
    }
    case "text": {
      let from = s(input.from_number);
      if (!from && s(input.to).replace(/\D/g, "").length > 6) {
        const res = await fetch(new URL("/api/ringlogix/messages", reach.origin), { headers: reach.headers, cache: "no-store" });
        const data = (await res.json().catch(() => ({}))) as { senders?: Array<{ number: string }> };
        from = data.senders?.[0]?.number ?? "";
      }
      const { status, data } = await post(reach, "/api/ringlogix/messages/new", { to: s(input.to), text: s(input.text), fromNumber: from || undefined });
      if (status >= 400) return { ok: false, message: s(data.error) || "The text didn't go out." };
      return { ok: true, message: "Sent." };
    }
    case "contact": {
      const { status, data } = await post(reach, "/api/ringlogix/contacts", {
        visibility: input.visibility === "company" ? "company" : "personal",
        first_name: s(input.first_name), last_name: s(input.last_name), company: s(input.company),
        cell_phone: s(input.cell_phone), work_phone: s(input.work_phone), email: s(input.email),
      });
      if (status === 409) return { ok: false, message: `Someone named ${s(input.first_name)} ${s(input.last_name)} is already in that contact book. Open Contacts to replace them, or use a different name.` };
      if (status >= 400) return { ok: false, message: s(data.error) || "The contact wasn't saved." };
      return { ok: true, message: `Saved ${s(input.first_name)} ${s(input.last_name)} to contacts.` };
    }
    case "phone_change": {
      const ctx = await requireSystem(s(input.customer_id));
      const id = await planJob(ctx, s(input.request));
      const job = await jobView(ctx.accountId, id);
      return { ok: true, message: "Here's the plan. Nothing has changed yet.", job: { ...job, account_id: ctx.accountId, account_name: ctx.accountName } };
    }
    case "phone_approve": {
      const ctx = await requireSystem(s(input.customer_id));
      const r = await approveJob(ctx, Number(input.job_id));
      const job = await jobView(ctx.accountId, Number(input.job_id));
      return { ok: r.ok, message: r.message, job: job ? { ...job, account_id: ctx.accountId, account_name: ctx.accountName } : undefined };
    }
    case "phone_revise": {
      const ctx = await requireSystem(s(input.customer_id));
      const answer = s(input.answer).trim();
      if (!answer) throw new PbxError("Say what to change, or answer the questions.");
      const id = await revisePlan(ctx, Number(input.job_id), answer.slice(0, 4000));
      const job = await jobView(ctx.accountId, id);
      return { ok: true, message: "Here's the updated plan. Nothing has changed yet.", job: { ...job, account_id: ctx.accountId, account_name: ctx.accountName } };
    }
    case "phone_discard": {
      const ctx = await requireSystem(s(input.customer_id));
      await discardJob(ctx, Number(input.job_id));
      return { ok: true, message: "Plan discarded. Nothing was changed." };
    }
  }
  throw new PbxError("Unknown action.");
}
