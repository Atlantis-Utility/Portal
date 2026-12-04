"use client";

import Link from "next/link";
import { Users, Phone, PhoneCall, ListOrdered, Hash, CheckCircle2, AlertTriangle, RefreshCw } from "lucide-react";
import StatCard from "@/components/ui/StatCard";
import { usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { formatPhone } from "@/lib/utils";

/** A phone system at a glance, and what needs attention. */

interface Overview {
  people: number;
  phones: { total: number; online: number; offline: Array<{ mac: string; extension: string; name: string; model: string; serial: string; lastOnline: string | null }> };
  queues: { total: number; empty: Array<{ queue: string; name: string; waiting: number }> };
  numbers: { total: number; unrouted: Array<{ number: string; label: string }> };
  liveCalls: number;
  recent: Array<{ summary: string; by: string; at: string; ok: boolean }>;
}

const macPretty = (m: string) => m.toUpperCase().match(/.{1,2}/g)?.join(":") ?? m;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });

/** One kind of problem: a heading with its count and where to fix it, then its rows. */
function IssueGroup({ icon: Icon, title, count, link, linkLabel, children }: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  count: number;
  link: string;
  linkLabel: string;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-line last:border-b-0">
      <div className="flex items-center gap-2.5 px-4 pt-3.5 pb-2.5">
        <span className="w-7 h-7 rounded-lg flex items-center justify-center bg-tint-amber text-ink-amber shrink-0"><Icon className="w-3.5 h-3.5" /></span>
        <h4 className="text-[13px] font-semibold text-fg">{title}</h4>
        <span className="badge badge-amber">{count}</span>
        <Link href={link} className="ml-auto text-[13px] text-brand hover:underline">{linkLabel}</Link>
      </div>
      {children}
    </div>
  );
}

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

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] items-start">
        <section className="card overflow-hidden">
          <div className="px-4 py-3.5 border-b border-line"><h3 className="section-title">Needs a look</h3></div>
          {!data ? (
            <p className="px-4 py-8 text-center text-sm text-fg-subtle">Loading…</p>
          ) : issues === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-fg-muted flex items-center justify-center gap-2"><CheckCircle2 className="w-4 h-4 text-ink-green" /> All phones online, every queue staffed, every number routed.</p>
          ) : (
            <div>
              {data.phones.offline.length > 0 && (
                <IssueGroup icon={Phone} title="Desk phones offline" count={data.phones.offline.length} link={href("/phone-system/phones")} linkLabel="Phones">
                  <div className="hidden sm:grid grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_9.5rem_7rem] gap-3 px-4 pb-1.5 text-[11px] font-medium uppercase tracking-wide text-fg-subtle">
                    <span>Extension</span><span>Model</span><span>MAC address</span><span className="text-right">Last online</span>
                  </div>
                  <ul className="divide-y divide-line border-t border-line">
                    {data.phones.offline.map((p) => (
                      <li key={p.mac} className="grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_9.5rem_7rem] items-center gap-x-3 gap-y-0.5 px-4 py-2.5">
                        <span className="min-w-0 flex items-center gap-2">
                          <span className="text-sm font-semibold text-fg tabular-nums">{p.extension}</span>
                          <span className="text-sm text-fg-muted truncate">{p.name || "No name"}</span>
                        </span>
                        <span className="text-[13px] text-fg-muted truncate order-3 sm:order-0 col-span-2 sm:col-span-1">
                          {p.model.replace(/^Yealink\s+/, "Yealink ")}{p.serial ? <span className="text-fg-subtle"> · S/N {p.serial}</span> : null}
                        </span>
                        <span className="font-mono text-[12.5px] text-fg-muted order-4 sm:order-0 col-span-2 sm:col-span-1">{macPretty(p.mac)}</span>
                        <span className="text-[13px] text-right tabular-nums order-2 sm:order-0">
                          {p.lastOnline ? <span className="text-fg-muted">{day(p.lastOnline)}</span> : <span className="badge badge-neutral">Never</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </IssueGroup>
              )}
              {data.queues.empty.length > 0 && (
                <IssueGroup icon={ListOrdered} title="Queues with nobody logged in" count={data.queues.empty.length} link={href("/phone-system/queues")} linkLabel="Queues">
                  <ul className="divide-y divide-line border-t border-line">
                    {data.queues.empty.map((q) => (
                      <li key={q.queue} className="flex items-center gap-3 px-4 py-2.5">
                        <span className="text-sm font-semibold text-fg tabular-nums">{q.queue}</span>
                        <span className="text-sm text-fg-muted truncate flex-1 min-w-0">{q.name || "No name"}</span>
                        {q.waiting > 0 ? <span className="badge badge-rose">{q.waiting} waiting</span> : <span className="text-[13px] text-fg-subtle">No agents</span>}
                      </li>
                    ))}
                  </ul>
                </IssueGroup>
              )}
              {data.numbers.unrouted.length > 0 && (
                <IssueGroup icon={Hash} title="Numbers that go nowhere" count={data.numbers.unrouted.length} link={href("/phone-system/numbers")} linkLabel="Numbers">
                  <ul className="divide-y divide-line border-t border-line">
                    {data.numbers.unrouted.map((n) => (
                      <li key={n.number} className="flex items-center gap-3 px-4 py-2.5">
                        <span className="text-sm font-semibold text-fg tabular-nums">{formatPhone(n.number)}</span>
                        <span className="text-sm text-fg-muted truncate flex-1 min-w-0">{n.label || "No label"}</span>
                        <span className="text-[13px] text-fg-subtle">Off or not routed</span>
                      </li>
                    ))}
                  </ul>
                </IssueGroup>
              )}
            </div>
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
