"use client";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import Select from "@/components/ui/Select";
import { TagChips } from "@/components/ui/TagPicker";
import { MESSAGE_TAGS, TAG_BY_KEY } from "@/lib/message-tags";
import { reconcileConversationTasks } from "@/lib/conversation-tasks";
import Link from "next/link";
import Header from "@/components/layout/Header";
import AddTaskDrawer, { type KanbanCard, type KanbanColumn } from "@/components/tasks/AddTaskDrawer";
import TaskDetailDrawer from "@/components/tasks/TaskDetailDrawer";
import { subscribeTasks, addTask, updateTask, removeTask } from "@/lib/db/tasks";
import { useAuth } from "@/lib/auth-context";
import { Plus, Search, RefreshCw, MessageSquare } from "lucide-react";

/**
 * The task board.
 *
 * Written for this app rather than carried over: the ERP's board also
 * showed tickets and project phases, neither of which exist here, and
 * most of that page was the machinery for merging the three.
 */
const COLUMNS: Array<{ key: KanbanColumn; label: string; tone: string }> = [
  { key: "backlog", label: "Backlog", tone: "bg-surface-3 text-fg-muted" },
  { key: "in-progress", label: "In progress", tone: "bg-tint-blue text-ink-blue" },
  { key: "review", label: "Review", tone: "bg-tint-amber text-ink-amber" },
  { key: "done", label: "Done", tone: "bg-tint-green text-ink-green" },
];

const PRIORITY: Record<string, string> = {
  high: "bg-tint-rose text-ink-rose",
  medium: "bg-tint-amber text-ink-amber",
  low: "bg-surface-3 text-fg-muted",
};

function dueLabel(card: KanbanCard): { text: string; late: boolean } {
  if (card.dueDateTbd || !card.dueDate) return { text: "No date", late: false };
  const due = new Date(card.dueDate);
  if (Number.isNaN(due.getTime())) return { text: card.dueDate, late: false };
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return {
    text: due.toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    late: due < today && card.column !== "done",
  };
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

  // Tagged conversations onto the board (and stale ones off), once a visit.
  const reconciled = useRef(false);
  useEffect(() => {
    if (reconciled.current || !authUser) return;
    reconciled.current = true;
    reconcileConversationTasks({ name: authUser.displayName || authUser.email || "", employeeId: authUser.accessEmployeeId })
      .catch((e) => console.warn("[tasks] couldn't sync tagged conversations", e));
  }, [authUser]);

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
        (c.tags ?? []).some((t) => t.toLowerCase().includes(q) || (TAG_BY_KEY[t]?.label ?? "").toLowerCase().includes(q)) ||
        c.assignees.some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [cards, search, mineOnly, me, tag]);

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
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="text-xs font-medium text-fg-subtle mr-1 shrink-0">Tags</span>
          {MESSAGE_TAGS.map((t) => {
            const on = tag === t.key;
            return (
              <button
                key={t.key}
                onClick={() => setTag(on ? "" : t.key)}
                aria-pressed={on}
                className={`shrink-0 inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border transition-colors ${
                  on ? `${t.className} border-transparent` : "border-line bg-surface text-fg-muted hover:border-line-strong hover:text-fg"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${t.dot}`} />
                {t.label}
                {tagCounts[t.key] ? <span className="tabular-nums opacity-70">{tagCounts[t.key]}</span> : null}
              </button>
            );
          })}
          {tag && (
            <button onClick={() => setTag("")} className="btn btn-ghost btn-sm shrink-0">Clear</button>
          )}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-fg-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search tasks"
              className="input h-8 w-64 max-w-full pl-8"
            />
          </div>
          <button
            onClick={() => setMineOnly((v) => !v)}
            className={`btn btn-sm shrink-0 ${
              mineOnly
                ? "border border-brand bg-brand-tint text-brand"
                : "btn-secondary"
            }`}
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
            return (
              <section key={col.key} className="bg-surface-2 border border-line rounded-xl flex flex-col min-h-40">
                <header className="flex items-center justify-between gap-2 px-4 py-3 border-b border-line">
                  <div className="flex items-center gap-2">
                    <span className={`badge ${col.tone}`}>
                      {col.label}
                    </span>
                    <span className="text-xs text-fg-subtle tabular-nums">{inColumn.length}</span>
                  </div>
                  <button
                    onClick={() => setAdding(col.key)}
                    data-tip={`Add to ${col.label}`}
                    className="btn btn-ghost btn-sm btn-icon w-7 h-7"
                  >
                    <Plus />
                  </button>
                </header>

                <div className="p-2.5 space-y-2">
                  {inColumn.length === 0 && (
                    <p className="text-xs text-fg-subtle text-center py-6">Nothing here.</p>
                  )}
                  {inColumn.map((card) => {
                    const due = dueLabel(card);
                    return (
                      <article
                        key={card.id}
                        className="card p-3 hover:border-line-strong hover:shadow-sm transition-[border-color,box-shadow]"
                      >
                        <button onClick={() => setOpen(card)} className="w-full text-left">
                          <p className="text-sm font-medium text-fg leading-snug">{card.title}</p>
                          {card.description && (
                            <p className="text-xs text-fg-subtle mt-1 line-clamp-2">{card.description}</p>
                          )}
                          {(card.tags ?? []).length > 0 && <div className="mt-2"><TagChips tags={card.tags} /></div>}
                        </button>

                        <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
                          <span className={`badge ${PRIORITY[card.priority] ?? PRIORITY.low}`}>
                            {card.priority}
                          </span>
                          <span className={`text-[11px] ${due.late ? "text-ink-rose font-medium" : "text-fg-subtle"}`}>
                            {due.text}
                          </span>
                          {card.conversation && (
                            <Link
                              href={`/messages?session=${encodeURIComponent(card.conversation.sessionId)}`}
                              className="badge badge-blue hover:opacity-80"
                              title={`Open the conversation with ${card.conversation.name}`}
                            >
                              <MessageSquare className="w-2.5 h-2.5" /> Conversation
                            </Link>
                          )}
                          {card.assignees.slice(0, 2).map((a) => (
                            <span key={a} className="badge badge-neutral">
                              {a}
                            </span>
                          ))}
                        </div>

                        {/* Moving a card without dragging it: unglamorous,
                            and it works on a phone, which drag and drop
                            does not. */}
                        <div className="mt-2">
                          <Select
                            value={card.column}
                            onChange={(v) => move(card, v as KanbanColumn)}
                            options={COLUMNS.map((c) => ({ value: c.key, label: `Move to ${c.label}` }))}
                          />
                        </div>
                      </article>
                    );
                  })}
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
