"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BellOff, CheckCheck, ChevronRight, RefreshCw, Search } from "lucide-react";
import Header from "@/components/layout/Header";
import Select from "@/components/ui/Select";
import { useAuth } from "@/lib/auth-context";
import {
  CATEGORY_LABEL,
  lookOf,
  markSeen,
  timeAgo,
  useSeenAt,
  type NotificationsAnswer,
  type PortalNotification,
} from "@/lib/use-portal-notifications";

/**
 * Every portal notification: who was added, removed or signed in for the
 * first time, access and passwords, accounts, tags and integrations.
 * Administrators see their own account; Atlantis staff see every account,
 * with an account filter.
 */

type Category = "all" | PortalNotification["category"];
const CATS: Category[] = ["all", "users", "access", "accounts", "settings"];

const dayLabel = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
};

export default function NotificationsPage() {
  const { authUser } = useAuth();
  const email = authUser?.email ?? "";
  const seenAt = useSeenAt(email);

  const [account, setAccount] = useState("all");
  const [category, setCategory] = useState<Category>("all");
  const [query, setQuery] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<NotificationsAnswer | null>(null);
  const [error, setError] = useState("");
  const [loadingMore, setLoadingMore] = useState(false);
  const [reload, setReload] = useState(0);

  // Search waits for a pause in typing.
  useEffect(() => {
    const t = setTimeout(() => setQ(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const params = useMemo(() => {
    const p = new URLSearchParams({ limit: "40" });
    if (account !== "all") p.set("account", account);
    if (category !== "all") p.set("category", category);
    if (q) p.set("q", q);
    return p;
  }, [account, category, q]);

  useEffect(() => {
    let live = true;
    fetch(`/api/notifications?${params}`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) { setError(b.error ?? "Couldn't load notifications."); return; }
        setError("");
        setData(b as NotificationsAnswer);
      })
      .catch(() => { if (live) setError("Couldn't load notifications."); });
    return () => { live = false; };
  }, [params, reload]);

  const loadMore = async () => {
    const last = data?.events.at(-1);
    if (!last) return;
    setLoadingMore(true);
    const p = new URLSearchParams(params);
    p.set("before", last.at);
    const r = await fetch(`/api/notifications?${p}`, { cache: "no-store" }).catch(() => null);
    const b = r?.ok ? ((await r.json()) as NotificationsAnswer) : null;
    setLoadingMore(false);
    if (b) setData((d) => (d ? { ...d, events: [...d.events, ...b.events], more: b.more } : b));
  };

  const accountName = useMemo(() => new Map((data?.accounts ?? []).map((a) => [a.id, a.name])), [data?.accounts]);
  const groups = useMemo(() => {
    const out: Array<{ day: string; items: PortalNotification[] }> = [];
    for (const e of data?.events ?? []) {
      const day = dayLabel(e.at);
      const g = out.at(-1);
      if (g && g.day === day) g.items.push(e);
      else out.push({ day, items: [e] });
    }
    return out;
  }, [data?.events]);
  const unread = (data?.events ?? []).filter((e) => Date.parse(e.at) > seenAt).length;

  if (authUser && !authUser.isAdmin) {
    return (
      <div>
        <Header title="Notifications" subtitle="Changes across your portal" />
        <div className="card py-14 text-center text-sm text-fg-muted">Notifications are for administrators.</div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl">
      <Header
        title="Notifications"
        subtitle={data?.staff ? "Changes across every customer's portal" : "Changes to your team, access and settings"}
        actions={
          unread > 0 ? (
            <button type="button" onClick={() => markSeen(email)} className="btn btn-secondary" data-tip="Mark every notification as read">
              <CheckCheck /> Mark all read
            </button>
          ) : undefined
        }
      />

      <section className="card overflow-hidden">
        {/* Toolbar: what, whose, and a search. */}
        <div className="flex flex-col lg:flex-row lg:items-center gap-3 px-4 py-3 border-b border-line">
          <div className="segmented overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden shrink-0" role="tablist" aria-label="Type">
            {CATS.map((c) => (
              <button
                key={c}
                type="button"
                role="tab"
                className="segmented-item"
                aria-selected={category === c}
                onClick={() => setCategory(c)}
                data-tip={c === "all" ? "Show every kind" : `Only ${CATEGORY_LABEL[c].toLowerCase()} changes`}
              >
                {c === "all" ? "All" : CATEGORY_LABEL[c]}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 lg:ml-auto min-w-0">
            {data?.staff && (
              <div className="w-56 shrink-0">
                <Select
                  value={account}
                  onChange={setAccount}
                  searchable
                  options={[{ value: "all", label: "All accounts" }, ...(data.accounts ?? []).map((a) => ({ value: a.id, label: a.name }))]}
                />
              </div>
            )}
            <label className="relative flex-1 min-w-0 lg:w-60 lg:flex-none">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle pointer-events-none" />
              <input
                className="input pl-9"
                placeholder="Search notifications"
                aria-label="Search notifications"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <button type="button" onClick={() => setReload((n) => n + 1)} className="btn btn-ghost btn-icon shrink-0" aria-label="Refresh" data-tip="Refresh">
              <RefreshCw />
            </button>
          </div>
        </div>

        {error ? (
          <p className="px-5 py-10 text-center text-sm text-fg-muted">{error}</p>
        ) : data?.missingTable ? (
          <div className="px-5 py-14 text-center">
            <p className="text-sm font-semibold text-fg">Notifications aren&apos;t set up yet</p>
            <p className="text-[13px] text-fg-subtle mt-1">They start once the portal&apos;s database update has been run.</p>
          </div>
        ) : !data ? (
          <div className="p-5 space-y-4">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex gap-3">
                <span className="w-9 h-9 rounded-full bg-surface-3 animate-pulse shrink-0" />
                <span className="flex-1 space-y-2 pt-1">
                  <span className="block h-3 w-2/3 rounded bg-surface-3 animate-pulse" />
                  <span className="block h-2.5 w-1/3 rounded bg-surface-3 animate-pulse" />
                </span>
              </div>
            ))}
          </div>
        ) : groups.length === 0 ? (
          <div className="px-5 py-16 text-center">
            <span className="mx-auto mb-3 w-12 h-12 rounded-full bg-surface-2 text-fg-subtle flex items-center justify-center"><BellOff className="w-5 h-5" /></span>
            <p className="text-sm font-semibold text-fg">{q || category !== "all" || account !== "all" ? "Nothing matches these filters" : "No notifications yet"}</p>
            <p className="text-[13px] text-fg-subtle mt-1">Users added or removed, access, passwords, accounts, tags and integrations show up here.</p>
          </div>
        ) : (
          <div>
            {groups.map((g) => (
              <div key={g.day}>
                <div className="sticky top-0 z-10 flex items-center gap-2 px-5 py-2 bg-surface-2/90 backdrop-blur border-b border-line-soft">
                  <span className="text-xs font-bold text-fg">{g.day}</span>
                  <span className="badge badge-neutral tabular-nums !text-[10px]">{g.items.length}</span>
                </div>
                <ul className="divide-y divide-line-soft">
                  {g.items.map((e) => {
                    const { icon: Icon, tint } = lookOf(e.kind);
                    const fresh = Date.parse(e.at) > seenAt;
                    const inner = (
                      <>
                        <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${tint}`}><Icon className="w-4 h-4" /></span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className={`text-sm leading-snug ${fresh ? "font-semibold" : "font-medium"} text-fg`}>{e.title}</span>
                            {fresh && <span className="w-2 h-2 rounded-full bg-brand shrink-0" aria-label="New" />}
                          </span>
                          {e.detail && <span className="block text-[13px] text-fg-muted mt-0.5 truncate">{e.detail}</span>}
                          <span className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-1.5 text-xs text-fg-subtle">
                            {data.staff && accountName.get(e.accountId) && (
                              <span className="badge badge-neutral !text-[10px]">{accountName.get(e.accountId)}</span>
                            )}
                            <span className="badge badge-brand !text-[10px]">{CATEGORY_LABEL[e.category]}</span>
                            {(e.actorName || e.actorEmail) && <span>by {e.actorName || e.actorEmail}</span>}
                          </span>
                        </span>
                        <span className="shrink-0 flex items-center gap-1.5 text-xs text-fg-subtle tabular-nums" data-tip={new Date(e.at).toLocaleString()}>
                          {timeAgo(e.at)}
                          {e.href && <ChevronRight className="w-4 h-4 text-fg-subtle group-hover:text-fg transition-colors" />}
                        </span>
                      </>
                    );
                    return (
                      <li key={e.id}>
                        {e.href ? (
                          <Link href={e.href} className="group flex items-start gap-3.5 px-5 py-3.5 hover:bg-surface-2 transition-colors">{inner}</Link>
                        ) : (
                          <div className="flex items-start gap-3.5 px-5 py-3.5">{inner}</div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
            {data.more && (
              <div className="px-5 py-4 border-t border-line text-center">
                <button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="btn btn-secondary btn-sm" data-tip="Show older notifications">
                  {loadingMore ? <RefreshCw className="animate-spin" /> : null} {loadingMore ? "Loading…" : "Load older"}
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
