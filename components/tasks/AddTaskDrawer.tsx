"use client";

import { useState } from "react";
import { Check } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import FormField, { inputClass } from "@/components/ui/FormField";
import { TagPicker } from "@/components/ui/TagPicker";
import DateTimePicker from "@/components/ui/DateTimePicker";
import Select from "@/components/ui/Select";
import { useEmployees } from "@/lib/db/employees";
import VisibilityPicker, { type Visibility } from "@/components/ui/VisibilityPicker";

import PersonAvatar from "@/components/ui/PersonAvatar";

export type KanbanColumn = "backlog" | "in-progress" | "review" | "done";
export type KanbanPriority = "high" | "medium" | "low";
export type MeetingPlatform = "zoom" | "meet" | "teams" | "webex" | "in-person";

export interface KanbanCard {
  id: string;
  type: "task" | "meeting" | "project" | "ticket";
  title: string;
  description: string;
  column: KanbanColumn;
  /**
   * When someone last moved this card on the board, ISO.
   *
   * Only meaningful for ticket-derived cards, whose column is otherwise
   * derived from the ticket's status: without this, a card dragged to In
   * Progress was overwritten by the ticket on the very next render and
   * appeared to snap back to Backlog. Comparing this against the ticket's
   * own updatedAt lets the later of the two win, so a drag sticks and a
   * status change made on the Tickets page still moves the card.
   */
  columnSetAt?: string;
  priority: KanbanPriority;
  assignees: string[];
  dueDate: string;
  dueDateTbd?: boolean;
  tags: string[];
  platform?: MeetingPlatform;
  meetingUrl?: string;
  meetingDate?: string;
  meetingTime?: string;
  duration?: number;
  projectId?: string;
  progress?: number;
  /** Manual override, meetings don't carry attendee emails to infer this from. */
  company?: string;
  /** Only set for email-sourced tickets, manual tickets have no working detail route to link to. */
  ticketId?: string;
  /**
   * Employee id of whoever created the card. Read-level fallback: the tasks
   * policy (supabase/migration-record-access.sql) lets you see a task you're
   * assigned to *or* created, so raising a task before deciding who owns it
   * doesn't immediately hide it from you.
   */
  createdBy?: string;
  /**
   * Who can see it, besides administrators (supabase/migration-task-visibility.sql):
   * "personal" (or unset) = whoever created it and the people assigned;
   * "selected" = those plus `sharedWith` (employee names, like assignees);
   * "company" = everyone on the account.
   */
  visibility?: "personal" | "selected" | "company";
  sharedWith?: string[];
  /**
   * Set on a task that comes from tagging a conversation in Messages
   * (lib/conversation-tasks.ts): which thread, so the card links back and
   * the tags stay in step with it.
   */
  conversation?: { sessionId: string; name: string; number?: string };
  /**
   * Set on a task Claude filed from a call's transcript (lib/call-tasks.ts):
   * which call (its CDR id), who it was with, and when.
   */
  call?: { id: string; with: string; at: number };
}

interface Props {
  open: boolean;
  onClose: () => void;
  onAdd: (card: KanbanCard) => void;
  defaultColumn?: KanbanColumn;
  /** Starting values, e.g. a task made from a conversation. Read when the drawer mounts. */
  initial?: { title?: string; description?: string; tags?: string[] };
}

const emptyForm = {
  title: "",
  description: "",
  column: "backlog" as KanbanColumn,
  priority: "medium" as KanbanPriority,
  dueDate: "",
  dueDateTbd: false,
  tags: "",
  assignees: [] as string[],
  visibility: "personal" as Visibility,
  sharedWith: [] as string[],
};

type FormErrors = Partial<Record<"title" | "dueDate", string>>;

export default function AddTaskDrawer({ open, onClose, onAdd, defaultColumn, initial }: Props) {
  const [form, setForm] = useState(() => ({
    ...emptyForm,
    title: initial?.title ?? "",
    description: initial?.description ?? "",
    tags: (initial?.tags ?? []).join(","),
  }));
  const [errors, setErrors] = useState<FormErrors>({});
  const employees = useEmployees();

  function set<K extends keyof typeof emptyForm>(field: K, value: (typeof emptyForm)[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field === "title" && errors.title) setErrors((p) => ({ ...p, title: undefined }));
    if ((field === "dueDate" || field === "dueDateTbd") && errors.dueDate)
      setErrors((p) => ({ ...p, dueDate: undefined }));
  }

  function toggleAssignee(name: string) {
    set(
      "assignees",
      form.assignees.includes(name) ? form.assignees.filter((n) => n !== name) : [...form.assignees, name],
    );
  }

  function validate(): boolean {
    const errs: FormErrors = {};
    if (!form.title.trim()) errs.title = "Title is required";
    if (!form.dueDateTbd && !form.dueDate) errs.dueDate = "Set a due date or mark as To be decided";
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  function handleSubmit() {
    if (!validate()) return;
    onAdd({
      id: `t-${Date.now()}`,
      type: "task",
      title: form.title.trim(),
      description: form.description.trim(),
      column: defaultColumn ?? form.column,
      priority: form.priority,
      assignees: form.assignees,
      visibility: form.visibility,
      sharedWith: form.visibility === "selected" ? form.sharedWith : [],
      dueDate: form.dueDateTbd ? "" : form.dueDate,
      dueDateTbd: form.dueDateTbd || undefined,
      tags: form.tags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
    });
    setForm(emptyForm);
    setErrors({});
    onClose();
  }

  function handleClose() {
    setForm(emptyForm);
    setErrors({});
    onClose();
  }

  return (
    <Drawer
      open={open}
      onClose={handleClose}
      title="New task"
      subtitle="Add a task to the board"
      footer={
        <>
          <button
            onClick={handleClose}
            className="btn btn-secondary"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            className="btn btn-primary"
          >
            Create Task
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-xs font-medium text-fg-subtle">Task Details</p>

        <FormField label="Title" required error={errors.title}>
          <input
            className={inputClass}
            placeholder="e.g. Fix authentication bug"
            value={form.title}
            onChange={(e) => set("title", e.target.value)}
          />
        </FormField>

        <FormField label="Description">
          <textarea
            className={`${inputClass} resize-none`}
            rows={3}
            placeholder="Describe what needs to be done..."
            value={form.description}
            onChange={(e) => set("description", e.target.value)}
          />
        </FormField>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <FormField label="Column">
            <Select
              value={defaultColumn ?? form.column}
              disabled={!!defaultColumn}
              onChange={(v) => set("column", v as KanbanColumn)}
              options={[
                { value: "backlog", label: "Backlog" },
                { value: "in-progress", label: "In Progress" },
                { value: "review", label: "In Review" },
                { value: "done", label: "Done" },
              ]}
            />
          </FormField>
          <FormField label="Priority">
            <Select
              value={form.priority}
              onChange={(v) => set("priority", v as KanbanPriority)}
              options={[
                { value: "high", label: "High" },
                { value: "medium", label: "Medium" },
                { value: "low", label: "Low" },
              ]}
            />
          </FormField>
        </div>

        <div>
          <div className="flex items-center justify-between mb-1.5">
            <span className="text-[13px] font-medium text-fg">
              Due Date
              {!form.dueDateTbd && <span className="text-ink-rose ml-0.5">*</span>}
            </span>
            <button
              type="button"
              onClick={() => set("dueDateTbd", !form.dueDateTbd)}
              className="flex items-center gap-1.5 text-xs text-fg-subtle hover:text-fg-muted transition-colors select-none"
            >
              <div
                className={`w-3.5 h-3.5 rounded border flex items-center justify-center transition-colors ${
                  form.dueDateTbd ? "bg-fg border-fg" : "border-line-strong hover:border-fg-subtle"
                }`}
              >
                {form.dueDateTbd && <Check className="w-2.5 h-2.5 text-surface" />}
              </div>
              To be decided
            </button>
          </div>
          {form.dueDateTbd ? (
            <div className="flex items-center h-9 px-3 rounded-lg border border-dashed border-line-strong bg-surface-2 text-sm text-fg-subtle">
              Will be set later
            </div>
          ) : (
            <DateTimePicker dateOnly value={form.dueDate} onChange={(v) => set("dueDate", v)} />
          )}
          {errors.dueDate && <p className="mt-1.5 text-xs text-ink-rose">{errors.dueDate}</p>}
        </div>

        <FormField label="Tags" hint="The same tags as Messages, so they filter together">
          <TagPicker value={form.tags.split(",").map((t) => t.trim()).filter(Boolean)} onChange={(t) => set("tags", t.join(","))} />
        </FormField>

        <div className="border-t border-line pt-4">
          <p className="text-xs font-medium text-fg-subtle mb-3">
            Assign To
            {form.assignees.length > 0 && (
              <span className="ml-2 font-normal text-brand">{form.assignees.length} selected</span>
            )}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          {employees.map((emp) => {
            const selected = form.assignees.includes(emp.name);
            return (
              <button
                key={emp.id}
                type="button"
                onClick={() => toggleAssignee(emp.name)}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg border text-left transition-colors ${
                  selected ? "border-brand bg-brand-tint" : "border-line hover:border-line-strong hover:bg-surface-2"
                }`}
              >
                <PersonAvatar name={emp.name} email={emp.email} avatar={emp.avatar ?? null} gender={emp.gender ?? null} size="sm" tip={false} className={`w-7! h-7! ${selected ? "ring-2 ring-brand ring-offset-1 ring-offset-surface" : ""}`} />
                <div className="min-w-0">
                  <p className={`text-xs font-medium truncate ${selected ? "text-brand" : "text-fg"}`}>
                    {emp.name}
                  </p>
                  <p className="text-[11px] text-fg-subtle truncate">{emp.department}</p>
                </div>
              </button>
            );
          })}
        </div>

        <div className="border-t border-line pt-4">
          <VisibilityPicker
            value={form.visibility} onChange={(v) => set("visibility", v)}
            people={employees.map((e) => ({ key: e.name, name: e.name, email: e.email }))}
            selected={form.sharedWith} onSelectedChange={(k) => set("sharedWith", k)}
            hints={{ personal: "You and the people assigned", selected: "Plus the people you choose", company: "Everyone at the company" }}
          />
        </div>
      </div>
    </Drawer>
  );
}
