"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import PersonAvatar from "@/components/ui/PersonAvatar";
import { useMessageTags } from "@/lib/use-message-tags";
import { ManageTagsButton } from "@/components/messages/ManageTags";
import { reconcileConversationTasks } from "@/lib/conversation-tasks";
import Link from "next/link";
import Header from "@/components/layout/Header";
import AddTaskDrawer, { type KanbanCard, type KanbanColumn } from "@/components/tasks/AddTaskDrawer";
import TaskDetailDrawer from "@/components/tasks/TaskDetailDrawer";
import { subscribeTasks, addTask, updateTask, removeTask } from "@/lib/db/tasks";
import { useAuth } from "@/lib/auth-context";
import { Plus, Search, RefreshCw, MessageSquare, GripVertical, CircleCheck, CircleAlert, CalendarDays } from "lucide-react";

/**
 * The task board.
 *
 * Written for this app rather than carried over: the ERP's board also
 * showed tickets and project phases, neither of which exist here, and
 * most of that page was the machinery for merging the three.
 */
const COLUMNS: Array<{ key: KanbanColumn; label: string; tone: string }> = [
  { key: "backlog", label: "Backlog", tone: "bg-fill-strong text-fg" },
  { key: "in-progress", label: "In progress", tone: "bg-brand-tint text-brand-strong" },
  { key: "review", label: "Review", tone: "bg-tint-amber text-ink-amber" },
  { key: "done", label: "Done", tone: "bg-tint-green text-ink-green" },
];

const PRIORITY: Record<string, { label: string; className: string }> = {
  high: { label: "High", className: "bg-tint-rose text-ink-rose" },
  medium: { label: "Medium", className: "bg-tint-amber text-ink-amber" },
  low: { label: "Low", className: "bg-fill-strong text-fg-muted" },
};

/** "Today", "Fri, Dec 18", "Overdue · Dec 14", "No date", or "Completed" once done. */
function dueLabel(card: KanbanCard): { text: string; tone: "done" | "none" | "late" | "set" } {
  if (card.column === "done") return { text: "Completed", tone: "done" };
  if (card.dueDateTbd || !card.dueDate) return { text: "No date", tone: "none" };
  // A bare date ("2026-12-18") is that day here, not midnight UTC.
  const due = /^\d{4}-\d{2}-\d{2}$/.test(card.dueDate) ? new Date(`${card.dueDate}T00:00:00`) : new Date(card.dueDate);
  if (Number.isNaN(due.getTime())) return { text: card.dueDate, tone: "set" };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(due);
  day.setHours(0, 0, 0, 0);
  if (day < today) return { text: `Overdue · ${due.toLocaleDateString("en-US", { month: "short", day: "numeric" })}`, tone: "late" };
  if (day.getTime() === today.getTime()) return { text: "Today", tone: "set" };
  return { text: due.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }), tone: "set" };
}

/** One card on the board: dragged by its handle (or anywhere), opened by a click. */
function TaskCard({
  card, dragging, onOpen, onDragStart, onDragEnd,
}: {
  card: KanbanCard;
  dragging: boolean;
  onOpen: () => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const { byKey } = useMessageTags();
  const due = dueLabel(card);
  const done = card.column === "done";
  const priority = PRIORITY[card.priority] ?? PRIORITY.low;
  const tags = (card.tags ?? []).map((k) => byKey[k]).filter(Boolean);
  const from = card.conversation ? `From Messages · ${card.conversation.name}` : card.description;
  const who = card.assignees[0] ?? "";
  return (
    <article
      draggable
      onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", card.id); onDragStart(); }}
      onDragEnd={onDragEnd}
      className={`group bg-surface border border-line rounded-[14px] shadow-xs hover:shadow-sm hover:border-line-strong transition-[box-shadow,border-color,opacity] ${
        dragging ? "opacity-40" : ""
      }`}
    >
      <button onClick={onOpen} className="w-full text-left px-3.5 pt-3.5 pb-3 flex gap-2.5">
        {done ? (
          <CircleCheck className="w-4 h-4 mt-0.5 shrink-0 text-surface fill-ink-green" />
        ) : (
          <GripVertical className="w-4 h-4 mt-0.5 shrink-0 text-fg-faint group-hover:text-fg-subtle cursor-grab" aria-hidden />
        )}
        <span className={`min-w-0 flex-1 ${done ? "opacity-60" : ""}`}>
          <span className={`block text-[14.5px] font-bold leading-snug text-fg ${done ? "line-through decoration-fg-subtle" : ""}`}>
            {card.title}
          </span>
          {from && <span className="text-[12.5px] text-fg-subtle mt-1 line-clamp-2 break-words">{from}</span>}
          {(tags.length > 0 || !done) && (
            <span className="flex flex-wrap items-center gap-1.5 mt-2.5">
              {tags.slice(0, 3).map((t) => (
                <span key={t.key} className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full border border-line text-[12px] font-semibold text-fg">
                  <span className={`w-1.5 h-1.5 rounded-full ${t.dot}`} />
                  {t.label}
                </span>
              ))}
              {tags.length > 3 && <span className="text-[11px] text-fg-subtle">+{tags.length - 3}</span>}
              {!done && (
                <span className={`inline-flex items-center h-6 px-2 rounded-md text-[12px] font-semibold ${priority.className}`}>
                  {priority.label}
                </span>
              )}
            </span>
          )}
        </span>
      </button>

      <div className={`mx-3.5 border-t border-line-soft py-2.5 flex items-center gap-2.5 ${done ? "opacity-60" : ""}`}>
        <span
          className={`inline-flex items-center gap-1.5 text-[12.5px] ${
            due.tone === "late" ? "text-ink-rose font-semibold"
            : due.tone === "set" ? "text-fg font-semibold"
            : "text-fg-subtle"
          }`}
        >
          {due.tone === "late" && <CircleAlert className="w-3.5 h-3.5 text-surface fill-ink-rose" />}
          {due.tone === "set" && <CalendarDays className="w-3.5 h-3.5 text-fg-muted" />}
          {due.text}
        </span>
        {card.conversation && (
          <Link
            href={`/messages?session=${encodeURIComponent(card.conversation.sessionId)}`}
            className="text-fg-subtle hover:text-brand-strong"
            data-tip={`Open the conversation with ${card.conversation.name}`}
            aria-label={`Open the conversation with ${card.conversation.name}`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
          </Link>
        )}
        {who && (
          <span className="ml-auto flex items-center gap-1.5 min-w-0">
            <PersonAvatar name={who} size="sm" />
            <span className="text-[12.5px] text-fg-muted truncate max-w-24">{who.split(" ")[0]}</span>
            {card.assignees.length > 1 && <span className="text-[11px] text-fg-subtle">+{card.assignees.length - 1}</span>}
          </span>
        )}
      </div>
    </article>
  );
}

export default function TasksPage() {
  const { authUser } = useAuth();
  const [cards, setCards] = useState<KanbanCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const [tag, setTag] = useState("");
  const [adding, setAdding] = useState<KanbanColumn | null>(null);
  const [open, setOpen] = useState<KanbanCard | null>(null);
  // Drag and drop between columns. On a phone, open the card and change its column.
  const [dragging, setDragging] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<KanbanColumn | null>(null);
  const tagSet = useMessageTags();

  // Tagged conversations onto the board (and stale ones off), once a visit.
  // Only once the account's tags are in: against the wrong list, a
  // conversation's task could be taken off the board.
  const reconciled = useRef(false);
  useEffect(() => {
    if (reconciled.current || !authUser || !tagSet.loaded) return;
    reconciled.current = true;
    reconcileConversationTasks(
      { name: authUser.displayName || authUser.email || "", employeeId: authUser.accessEmployeeId },
      tagSet.tags.map((t) => t.key),
    ).catch((e) => console.warn("[tasks] couldn't sync tagged conversations", e));
  }, [authUser, tagSet.loaded, tagSet.tags]);

  useEffect(() => {
    const unsubscribe = subscribeTasks((next) => {
      setCards(next);
      setLoading(false);
    });
    return unsubscribe;
  }, []);

  const me = (authUser?.displayName ?? "").trim().toLowerCase();

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return cards.filter((c) => {
      if (mineOnly && me && !c.assignees.some((a) => a.trim().toLowerCase() === me)) return false;
      if (tag && !(c.tags ?? []).includes(tag)) return false;
      if (!q) return true;
      return (
        c.title.toLowerCase().includes(q) ||
        c.description.toLowerCase().includes(q) ||
        // By key or by the label people see ("follow-up" / "Follow up").
        (c.tags ?? []).some((t) => t.toLowerCase().includes(q) || (tagSet.byKey[t]?.label ?? "").toLowerCase().includes(q)) ||
        c.assignees.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [cards, search, mineOnly, me, tag, tagSet.byKey]);

  // How many tasks carry each tag, for the filter row.
  const tagCounts = useMemo(() => {
    const n: Record<string, number> = {};
    for (const c of cards) for (const t of c.tags ?? []) n[t] = (n[t] ?? 0) + 1;
    return n;
  }, [cards]);

  const move = useCallback(async (card: KanbanCard, column: KanbanColumn) => {
    // Optimistic: the board should answer the click, not the network.
    setCards((prev) => prev.map((c) => (c.id === card.id ? { ...c, column } : c)));
    await updateTask(card.id, { column, columnSetAt: new Date().toISOString() });
  }, []);

  return (
    <div>
      <Header
        title="Tasks"
        subtitle="What is on, who has it, and what is overdue"
        actions={
          <button
            onClick={() => setAdding("backlog")}
            className="btn btn-primary"
          >
            <Plus />
            New task
          </button>
        }
      />

      {/* Filters on the left (the same tags as Messages: one click shows
          only those tasks), search and "Only mine" on the right. */}
      <div className="flex flex-wrap items-center gap-2 mb-5">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-[13px] text-fg-muted mr-1.5 shrink-0">Tags</span>
          {tagSet.tags.map((t) => {
            const on = tag === t.key;
            return (
              <button
                key={t.key}
                onClick={() => setTag(on ? "" : t.key)}
                aria-pressed={on}
                className={`shrink-0 inline-flex items-center gap-1.5 h-7 px-2.5 rounded-full border text-[12.5px] font-semibold transition-colors ${
                  on ? `${t.className} border-transparent` : "border-line bg-surface text-fg hover:border-line-strong"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${t.dot}`} />
                {t.label}
                {tagCounts[t.key] ? <span className="tabular-nums font-normal text-fg-subtle">{tagCounts[t.key]}</span> : null}
              </button>
            );
          })}
          {tag && (
            <button onClick={() => setTag("")} className="btn btn-ghost btn-sm shrink-0">Clear</button>
          )}
          <ManageTagsButton className="btn btn-plain btn-sm shrink-0" />
        </div>

        <div className="ml-auto flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-fg-subtle absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks"
              className="input h-8 w-56 max-w-full pl-8 rounded-full"
            />
          </div>
          <button
            onClick={() => setMineOnly((v) => !v)}
            aria-pressed={mineOnly}
            className={`btn btn-sm shrink-0 ${mineOnly ? "bg-fg text-surface font-semibold hover:bg-fg/85" : "btn-secondary"}`}
          >
            Only mine
          </button>
        </div>
      </div>

      {loading ? (
        <div className="card py-10 text-center">
          <RefreshCw className="w-5 h-5 animate-spin text-fg-subtle mx-auto mb-3" />
          <p className="text-sm text-fg-muted">Loading the board…</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {COLUMNS.map((col) => {
            const inColumn = visible.filter((c) => c.column === col.key);
            const target = dropOn === col.key;
            return (
              <section
                key={col.key}
                onDragOver={(e) => { if (dragging) { e.preventDefault(); setDropOn(col.key); } }}
                onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropOn((d) => (d === col.key ? null : d)); }}
                onDrop={(e) => {
                  e.preventDefault();
                  const card = cards.find((c) => c.id === dragging);
                  setDropOn(null);
                  setDragging(null);
                  if (card && card.column !== col.key) void move(card, col.key);
                }}
                className={`rounded-[18px] p-2.5 flex flex-col min-h-40 transition-colors ${
                  target ? "bg-brand-tint ring-2 ring-brand/30" : "bg-surface-3/70"
                }`}
              >
                <header className="flex items-center justify-between gap-2 px-1.5 pt-0.5 pb-2.5">
                  <div className="flex items-center gap-2">
                    <span className={`inline-flex items-center h-6 px-2.5 rounded-full text-[12.5px] font-semibold ${col.tone}`}>
                      {col.label}
                    </span>
                    <span className="text-[13px] text-fg-subtle tabular-nums">{inColumn.length}</span>
                  </div>
                  <button
                    onClick={() => setAdding(col.key)}
                    data-tip={`Add to ${col.label}`}
                    aria-label={`Add to ${col.label}`}
                    className="btn btn-ghost btn-sm btn-icon w-7 h-7"
                  >
                    <Plus />
                  </button>
                </header>

                <div className="space-y-2.5">
                  {inColumn.length === 0 && (
                    <p className="text-[13px] text-fg-subtle text-center py-8">{target ? "Drop it here" : "Nothing here."}</p>
                  )}
                  {inColumn.map((card) => (
                    <TaskCard
                      key={card.id}
                      card={card}
                      dragging={dragging === card.id}
                      onOpen={() => setOpen(card)}
                      onDragStart={() => setDragging(card.id)}
                      onDragEnd={() => { setDragging(null); setDropOn(null); }}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <AddTaskDrawer
        open={adding !== null}
        defaultColumn={adding ?? "backlog"}
        onClose={() => setAdding(null)}
        onAdd={async (card) => {
          await addTask({ ...card, createdBy: authUser?.accessEmployeeId ?? undefined });
          setAdding(null);
        }}
      />

      <TaskDetailDrawer
        card={open}
        open={open !== null}
        onClose={() => setOpen(null)}
        onUpdate={async (id, patch) => { await updateTask(id, patch); }}
        onDelete={async (id) => { await removeTask(id); setOpen(null); }}
      />
    </div>
  );
}
