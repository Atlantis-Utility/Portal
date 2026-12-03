"use client";

import { useState } from "react";
import { RefreshCw, ChevronDown, CheckCircle2, XCircle } from "lucide-react";
import { usePbxData } from "@/components/pbx/PbxProvider";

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

export default function PbxChangesPage() {
  const { data, error, reload } = usePbxData<{ changes: Change[]; missing: boolean }>("/api/pbx/changes");
  const [open, setOpen] = useState<number | null>(null);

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
        {!data && !error && <p className="px-4 py-10 text-center text-sm text-fg-subtle">Loading…</p>}
        {data && data.changes.length === 0 && !data.missing && <p className="px-4 py-10 text-center text-sm text-fg-muted">No changes made from the portal yet.</p>}
        <ul className="divide-y divide-line">
          {(data?.changes ?? []).map((c) => {
            const rows = open === c.id ? diff(c.before, c.after) : [];
            return (
              <li key={c.id}>
                <button type="button" onClick={() => setOpen(open === c.id ? null : c.id)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 transition-colors">
                  {c.ok ? <CheckCircle2 className="w-4 h-4 text-ink-green shrink-0" /> : <XCircle className="w-4 h-4 text-ink-rose shrink-0" />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm text-fg">{c.summary}</span>
                    <span className="block text-xs text-fg-subtle">{c.by} · {when(c.at)}{!c.ok && c.error ? ` · ${c.error}` : ""}</span>
                  </span>
                  <ChevronDown className={`w-4 h-4 text-fg-subtle shrink-0 transition-transform ${open === c.id ? "rotate-180" : ""}`} />
                </button>
                {open === c.id && (
                  <div className="px-4 pb-4">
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
