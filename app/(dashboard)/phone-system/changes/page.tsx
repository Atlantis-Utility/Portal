"use client";

import { useState } from "react";
import { RefreshCw, ChevronDown, CheckCircle2, XCircle, Search, Undo2 } from "lucide-react";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/lib/toast";

/** Every change made to this phone system from the portal: who, when, and what it was before and after. */

interface Change {
  id: number;
  by: string;
  resource: string;
  key: string;
  action: string;
  summary: string;
  before: unknown;
  after: unknown;
  ok: boolean;
  error: string | null;
  at: string;
  undoneBy: number | null;
  undoBlocker: string | null;
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const show = (v: unknown) => (v === undefined || v === null || v === "" ? "-" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** The fields that differ between before and after, flattened one level. */
function diff(before: unknown, after: unknown): Array<{ field: string; from: string; to: string }> {
  const a = (before && typeof before === "object" ? before : {}) as Record<string, unknown>;
  const b = (after && typeof after === "object" ? after : {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => !/datetime|modified|count|current|password|pin/i.test(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k]))
    .map((k) => ({ field: k, from: show(a[k]), to: show(b[k]) }));
}

const AREAS: Array<[string, string, string[]]> = [
  ["all", "All", []],
  ["users", "Users", ["user", "forwarding"]],
  ["phones", "Phones", ["buttons", "phone", "setup", "replace", "retire"]],
  ["routing", "Numbers, timeframes & menus", ["phonenumber", "schedule", "timeframe", "menu", "menugreeting"]],
  ["queues", "Queues", ["callqueue", "agent"]],
  ["audio", "Recordings", ["greeting", "moh"]],
  ["other", "Texting & settings", ["smsnumber", "domain"]],
];

export default function PbxChangesPage() {
  const { data, error, reload } = usePbxData<{ changes: Change[]; missing: boolean }>("/api/pbx/changes");
  const [open, setOpen] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [area, setArea] = useState("all");
  const [failedOnly, setFailedOnly] = useState(false);
  const [undoing, setUndoing] = useState<number | null>(null);
  const { query } = usePbx();
  const confirm = useConfirm();
  const toast = useToast();

  async function undo(c: Change) {
    const yes = await confirm({
      title: "Undo this change?",
      description: `${c.summary}. This puts it back the way it was before, straight away. If it has been changed again since, the undo is refused so nothing newer is lost.`,
      confirmLabel: "Undo it",
      variant: "warning",
    });
    if (!yes) return;
    setUndoing(c.id);
    try {
      const r = await pbxSend<{ message: string }>(query, `/api/pbx/changes/${c.id}/undo`, "POST");
      toast.success(r.message || "Undone.");
      reload();
    } catch (e) { toast.error((e as Error).message); }
    setUndoing(null);
  }
  const shown = (data?.changes ?? []).filter((c) =>
    (area === "all" || (AREAS.find(([k]) => k === area)?.[2] ?? []).includes(c.resource)) &&
    (!failedOnly || !c.ok) &&
    (!search.trim() || `${c.summary} ${c.by} ${c.key}`.toLowerCase().includes(search.trim().toLowerCase())));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-fg">Change log</h2>
          <p className="text-[13px] text-fg-muted">Every change made to this phone system from the portal, with what it was before.</p>
        </div>
        <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      {data?.missing && (
        <p className="text-sm rounded-lg px-4 py-3 bg-tint-amber text-ink-amber">
          The change log isn&apos;t switched on yet: run <span className="font-mono">supabase/migration-pbx-changes.sql</span> in Supabase. Changes still work meanwhile; they just aren&apos;t recorded.
        </p>
      )}

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-line">
          <span className="segmented overflow-x-auto max-w-full">
            {AREAS.map(([k, l]) => (
              <button key={k} type="button" className="segmented-item whitespace-nowrap" aria-pressed={area === k} onClick={() => setArea(k)}>{l}</button>
            ))}
          </span>
          <label className="flex items-center gap-1.5 text-[13px] text-fg-muted cursor-pointer">
            <input type="checkbox" checked={failedOnly} onChange={(e) => setFailedOnly(e.target.checked)} className="accent-[var(--brand)]" /> Failed only
          </label>
          <label className="relative block ml-auto w-full sm:w-56">
            <Search className="w-4 h-4 text-fg-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search changes or people" className="input h-8 pl-8" />
          </label>
        </div>
        {!data && !error && <p className="px-4 py-10 text-center text-sm text-fg-subtle">Loading…</p>}
        {data && data.changes.length > 0 && shown.length === 0 && <p className="px-4 py-10 text-center text-sm text-fg-muted">Nothing matches.</p>}
        {data && data.changes.length === 0 && !data.missing && <p className="px-4 py-10 text-center text-sm text-fg-muted">No changes made from the portal yet.</p>}
        <ul className="divide-y divide-line">
          {shown.map((c) => {
            const rows = open === c.id ? diff(c.before, c.after) : [];
            return (
              <li key={c.id}>
                <div className="flex items-center gap-2 pr-3 hover:bg-surface-2 transition-colors">
                  <button type="button" onClick={() => setOpen(open === c.id ? null : c.id)} className="flex-1 min-w-0 flex items-center gap-3 pl-4 py-3 text-left">
                    {c.action.startsWith("undo:") ? <Undo2 className="w-4 h-4 text-ink-blue shrink-0" /> : c.ok ? <CheckCircle2 className="w-4 h-4 text-ink-green shrink-0" /> : <XCircle className="w-4 h-4 text-ink-rose shrink-0" />}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2 text-sm text-fg">
                        <span className="truncate">{c.summary}</span>
                        {c.undoneBy && <span className="badge badge-neutral shrink-0">Undone</span>}
                      </span>
                      <span className="block text-xs text-fg-subtle">{c.by} · {when(c.at)}{!c.ok && c.error ? ` · ${c.error}` : ""}</span>
                    </span>
                    <ChevronDown className={`w-4 h-4 text-fg-subtle shrink-0 transition-transform ${open === c.id ? "rotate-180" : ""}`} />
                  </button>
                  {!c.undoBlocker && (
                    <button type="button" onClick={() => undo(c)} disabled={undoing !== null} className="btn btn-sm btn-secondary shrink-0" data-tip="Put this back the way it was">
                      {undoing === c.id ? <RefreshCw className="animate-spin" /> : <Undo2 />} Undo
                    </button>
                  )}
                </div>
                {open === c.id && (
                  <div className="px-4 pb-4 space-y-2">
                    {c.undoBlocker && !c.action.startsWith("undo:") && <p className="text-[13px] text-fg-muted">Can&apos;t be undone: {c.undoBlocker}</p>}
                    {rows.length === 0 ? (
                      <p className="text-[13px] text-fg-subtle">Nothing differs between before and after.</p>
                    ) : (
                      <div className="rounded-[12px] border border-line overflow-x-auto">
                        <table className="w-full text-[13px]">
                          <thead className="bg-surface-2 text-fg-muted">
                            <tr><th className="text-left font-medium px-3 py-2">Setting</th><th className="text-left font-medium px-3 py-2">Before</th><th className="text-left font-medium px-3 py-2">After</th></tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {rows.map((r) => (
                              <tr key={r.field}>
                                <td className="px-3 py-2 font-mono text-xs text-fg-muted whitespace-nowrap">{r.field}</td>
                                <td className="px-3 py-2 text-fg-muted break-all">{r.from}</td>
                                <td className="px-3 py-2 text-fg break-all">{r.to}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
