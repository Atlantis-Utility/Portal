"use client";

import Link from "next/link";
import { Users, Phone, PhoneCall, ListOrdered, Hash, CheckCircle2, AlertTriangle, RefreshCw } from "lucide-react";
import StatCard from "@/components/ui/StatCard";
import { usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { formatPhone } from "@/lib/utils";

/** A phone system at a glance, and what needs attention. */

interface Overview {
  people: number;
  phones: { total: number; online: number; offline: Array<{ mac: string; extension: string; model: string; lastFetched: string | null }> };
  queues: { total: number; empty: Array<{ queue: string; name: string; waiting: number }> };
  numbers: { total: number; unrouted: Array<{ number: string; label: string }> };
  liveCalls: number;
  recent: Array<{ summary: string; by: string; at: string; ok: boolean }>;
}

const macPretty = (m: string) => m.toUpperCase().match(/.{1,2}/g)?.join(":") ?? m;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export default function PhoneSystemOverview() {
  const { query } = usePbx();
  const { data, error, reload } = usePbxData<Overview>("/api/pbx/overview");
  const href = (p: string) => `${p}?${query}`;
  const issues = data ? data.phones.offline.length + data.queues.empty.length + data.numbers.unrouted.length : 0;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-fg">Overview</h2>
          <p className="text-[13px] text-fg-muted">The phone system right now, and anything that needs a look.</p>
        </div>
        <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label="People" value={data?.people ?? 0} icon={Users} tone="bg-tint-orange text-ink-orange" loading={!data} href={href("/phone-system/users")} />
        <StatCard label="Desk phones online" value={data ? `${data.phones.online}/${data.phones.total}` : 0} icon={Phone} tone="bg-tint-green text-ink-green" loading={!data} href={href("/phone-system/phones")} />
        <StatCard label="Calls right now" value={data?.liveCalls ?? 0} icon={PhoneCall} tone="bg-tint-blue text-ink-blue" loading={!data} />
        <StatCard label="Needs a look" value={issues} icon={AlertTriangle} tone={issues ? "bg-tint-amber text-ink-amber" : "bg-tint-slate text-ink-slate"} loading={!data} alert={issues > 0} />
      </div>

      <div className="grid gap-5 xl:grid-cols-2 items-start">
        <section className="card overflow-hidden">
          <div className="px-4 py-3.5 border-b border-line"><h3 className="section-title">Needs a look</h3></div>
          {!data ? (
            <p className="px-4 py-8 text-center text-sm text-fg-subtle">Loading…</p>
          ) : issues === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-fg-muted flex items-center justify-center gap-2"><CheckCircle2 className="w-4 h-4 text-ink-green" /> All phones online, every queue staffed, every number routed.</p>
          ) : (
            <ul className="divide-y divide-line">
              {data.phones.offline.map((p) => (
                <li key={p.mac} className="flex items-center gap-3 px-4 py-3">
                  <span className="w-8 h-8 rounded-lg flex items-center justify-center bg-tint-amber text-ink-amber shrink-0"><Phone className="w-4 h-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-fg">Phone offline · {p.extension}</span>
                    <span className="block text-xs text-fg-subtle">{p.model} · <span className="font-mono">{macPretty(p.mac)}</span>{p.lastFetched ? ` · last seen ${when(p.lastFetched)}` : " · never connected"}</span>
                  </span>
                  <Link href={href("/phone-system/phones")} className="btn btn-sm btn-ghost">Phones</Link>
                </li>
              ))}
              {data.queues.empty.map((q) => (
                <li key={q.queue} className="flex items-center gap-3 px-4 py-3">
                  <span className="w-8 h-8 rounded-lg flex items-center justify-center bg-tint-amber text-ink-amber shrink-0"><ListOrdered className="w-4 h-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-fg">Nobody logged in · {q.queue}{q.name ? ` ${q.name}` : ""}</span>
                    <span className="block text-xs text-fg-subtle">{q.waiting ? `${q.waiting} waiting now` : "Calls to this queue won't be answered by an agent"}</span>
                  </span>
                </li>
              ))}
              {data.numbers.unrouted.map((n) => (
                <li key={n.number} className="flex items-center gap-3 px-4 py-3">
                  <span className="w-8 h-8 rounded-lg flex items-center justify-center bg-tint-amber text-ink-amber shrink-0"><Hash className="w-4 h-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-fg">Number goes nowhere · {formatPhone(n.number)}</span>
                    <span className="block text-xs text-fg-subtle">{n.label || "Switched off or not routed"}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card overflow-hidden">
          <div className="px-4 py-3.5 border-b border-line flex items-center">
            <h3 className="section-title">Recent changes</h3>
            <Link href={href("/phone-system/changes")} className="ml-auto text-[13px] text-brand hover:underline">Change log</Link>
          </div>
          {!data ? (
            <p className="px-4 py-8 text-center text-sm text-fg-subtle">Loading…</p>
          ) : data.recent.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-fg-muted">No changes made from the portal yet.</p>
          ) : (
            <ul className="divide-y divide-line">
              {data.recent.map((c, i) => (
                <li key={i} className="px-4 py-3">
                  <p className="text-sm text-fg flex items-center gap-2">
                    {!c.ok && <span className="badge badge-rose">Failed</span>}
                    {c.summary}
                  </p>
                  <p className="text-xs text-fg-subtle">{c.by} · {when(c.at)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
