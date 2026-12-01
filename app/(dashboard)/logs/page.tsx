"use client";

import { useState, useEffect, useMemo } from "react";
import {
  Search, Trash2, Users, FolderKanban, Settings,
  Shield, Wifi, Layers, LogIn, Filter, Bell, BellRing, ScrollText, CalendarDays, CalendarRange,
} from "lucide-react";
import StatCard from "@/components/ui/StatCard";
import Select from "@/components/ui/Select";
import { getLogs, visibleLogs, type ActivityLogEntry, type LogCategory } from "@/lib/activity-log";
import { useAuth } from "@/lib/auth-context";
import ExportMenu from "@/components/ui/ExportMenu";
import { getInitials } from "@/lib/utils";

// ── Category config ───────────────────────────────────────────────────────────

const CATEGORY_CONFIG: Record<LogCategory, {
  label: string;
  bg: string;
  text: string;
  border: string;
  icon: React.ElementType;
}> = {
  auth:      { label: "Auth",      bg: "bg-surface-3",   text: "text-fg-muted",    border: "border-line",   icon: LogIn      },
  employees: { label: "Users", bg: "bg-surface-2",   text: "text-fg", border: "border-line",   icon: Users      },
  projects:  { label: "Projects",  bg: "bg-tint-blue",   text: "text-ink-indigo", border: "border-ink-indigo/30",   icon: FolderKanban },
  settings:  { label: "Settings",  bg: "bg-surface-3",   text: "text-fg-muted",    border: "border-line",   icon: Settings   },
  access:    { label: "Access",    bg: "bg-tint-amber",   text: "text-ink-amber", border: "border-ink-amber/30",   icon: Shield     },
  network:      { label: "Network",      bg: "bg-tint-rose",   text: "text-ink-rose", border: "border-ink-rose/30",   icon: Wifi       },
  system:       { label: "System",       bg: "bg-tint-green",   text: "text-ink-green", border: "border-ink-green/30",   icon: Layers     },
  notification: { label: "Notification", bg: "bg-tint-violet",   text: "text-ink-violet", border: "border-ink-violet/30",   icon: BellRing   },
};

const ALL_CATEGORIES: LogCategory[] = ["auth", "employees", "projects", "settings", "access", "network", "system"];

const DATE_FILTERS = [
  { label: "All time", value: "all" },
  { label: "Today",    value: "today" },
  { label: "7 days",   value: "7d"   },
  { label: "30 days",  value: "30d"  },
] as const;

type DateFilter = (typeof DATE_FILTERS)[number]["value"];

// ── Helpers ───────────────────────────────────────────────────────────────────

function timeAgo(ts: string): string {
  const m = Math.floor((Date.now() - new Date(ts).getTime()) / 60000);
  if (m < 1)   return "just now";
  if (m < 60)  return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24)  return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function fmtTimestamp(ts: string): { date: string; time: string } {
  const d = new Date(ts);
  return {
    date: d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
    time: d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true }),
  };
}

function withinDateFilter(ts: string, filter: DateFilter): boolean {
  if (filter === "all") return true;
  const now = Date.now();
  const t = new Date(ts).getTime();
  if (filter === "today") {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return t >= start.getTime();
  }
  if (filter === "7d")  return t >= now - 7  * 86_400_000;
  if (filter === "30d") return t >= now - 30 * 86_400_000;
  return true;
}


// ── Avatar ────────────────────────────────────────────────────────────────────

function UserAvatar({ name }: { name: string }) {
  const isAdmin = name === "Admin";
  return (
    <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 text-[11px] font-semibold ${
      isAdmin ? "bg-fg text-surface" : "bg-surface-3 text-fg-muted"
    }`}>
      {getInitials(name)}
    </div>
  );
}

// ── Log Row ───────────────────────────────────────────────────────────────────

function LogRow({ entry }: { entry: ActivityLogEntry }) {
  // Logs live in the browser, so an old one can carry a category this
  // version no longer has; it shows as System rather than crashing.
  const cat = CATEGORY_CONFIG[entry.category] ?? CATEGORY_CONFIG.system;
  const CatIcon = cat.icon;
  const { date, time } = fmtTimestamp(entry.timestamp);

  return (
    <tr className="hover:bg-surface-2 transition-colors">
      {/* Time */}
      <td className="px-4 py-3.5 w-36 shrink-0">
        <p className="text-xs font-medium text-fg tabular-nums">{time}</p>
        <p className="text-[11px] text-fg-subtle mt-0.5">{date}</p>
        <p className="text-[11px] text-fg-subtle mt-0.5">{timeAgo(entry.timestamp)}</p>
      </td>

      {/* User */}
      <td className="px-4 py-3.5 w-36">
        <div className="flex items-center gap-2">
          <UserAvatar name={entry.userName} />
          <span className="text-xs font-medium text-fg truncate max-w-24">{entry.userName}</span>
        </div>
      </td>

      {/* Category */}
      <td className="px-4 py-3.5 w-32">
        <span className={`badge border ${cat.bg} ${cat.text} ${cat.border}`}>
          <CatIcon className="w-3 h-3 shrink-0" />
          {cat.label}
        </span>
      </td>

      {/* Action + Detail */}
      <td className="px-4 py-3.5">
        <p className="text-[13px] font-medium text-fg leading-tight">{entry.action}</p>
        <p className="text-xs text-fg-muted mt-0.5 leading-snug">{entry.detail}</p>
      </td>
    </tr>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default function LogsPage() {
  // Everything below is read during the first render: AuthGuard means this
  // page never hydrates against server HTML, so localStorage and the URL are
  // there to read.
  const [allLogs, setAllLogs]       = useState<ActivityLogEntry[]>(getLogs);
  const [search, setSearch]         = useState("");
  const [catFilter, setCatFilter]   = useState<LogCategory | "all" | "notifications">(() =>
    new URLSearchParams(window.location.search).get("filter") === "notifications" ? "notifications" : "all",
  );
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [isAdmin]                   = useState(() => !localStorage.getItem("current_user_id"));
  const { authUser } = useAuth();

  // Live updates.
  useEffect(() => {
    function onEntry() { setAllLogs(getLogs()); }
    window.addEventListener("activity-log-entry", onEntry as EventListener);
    return () => window.removeEventListener("activity-log-entry", onEntry as EventListener);
  }, []);

  // Filtered by the viewer's page grants before anything else sees it, so
  // the counts, the pills and the CSV all agree with what the list shows.
  const access = authUser?.access;
  const logs = useMemo(() => visibleLogs(allLogs, access), [allLogs, access]);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return logs.filter((e) => {
      if (catFilter === "notifications") {
        if (!["notification", "network", "system"].includes(e.category)) return false;
      } else if (catFilter !== "all" && e.category !== catFilter) return false;
      if (!withinDateFilter(e.timestamp, dateFilter)) return false;
      if (q && !e.action.toLowerCase().includes(q) && !e.detail.toLowerCase().includes(q) && !e.userName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [logs, search, catFilter, dateFilter]);

  const exportData = () => ({
    filename: `atlantis-audit-log-${new Date().toISOString().slice(0, 10)}`,
    title: "Activity Log",
    headers: ["Timestamp", "User", "Category", "Action", "Detail"],
    rows: filtered.map((e) => [
      new Date(e.timestamp).toLocaleString(), e.userName, e.category, e.action, e.detail,
    ]),
  });

  const notifCount = useMemo(
    () => logs.filter((e) => ["notification", "network", "system"].includes(e.category)).length,
    [logs]
  );

  // Category counts for the filter pills
  const catCounts = useMemo(() => {
    const counts: Partial<Record<LogCategory, number>> = {};
    logs.forEach((e) => { counts[e.category] = (counts[e.category] ?? 0) + 1; });
    return counts;
  }, [logs]);


  return (
    <div>
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em] text-fg">Activity Log</h1>
          <p className="text-sm text-fg-muted mt-1">
            {logs.length.toLocaleString()} total entr{logs.length === 1 ? "y" : "ies"}, every change recorded
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ExportMenu data={exportData} disabled={filtered.length === 0} />
          {isAdmin && (
            <div className="relative group">
              <button
                disabled
                className="btn btn-secondary"
              >
                <Trash2 /> Clear logs
              </button>
              <div className="absolute right-0 top-full mt-2 w-64 bg-fg text-surface text-xs rounded-lg px-3 py-2.5 opacity-0 group-hover:opacity-100 pointer-events-none transition-opacity z-50 leading-relaxed">
                <div className="absolute right-6 bottom-full w-0 h-0 border-l-[6px] border-r-[6px] border-b-[6px] border-l-transparent border-r-transparent border-b-fg" />
                To clear logs, contact the technical team at{" "}
                <a className="underline font-medium text-surface pointer-events-auto" href="mailto:yash.h@atlantisutility.com">
                  yash.h@atlantisutility.com
                </a>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <StatCard label="Total entries" value={logs.length} icon={ScrollText} tone="bg-tint-slate text-ink-slate" />
        <StatCard label="Today" value={logs.filter((e) => withinDateFilter(e.timestamp, "today")).length} icon={CalendarDays} tone="bg-tint-blue text-ink-blue" />
        <StatCard label="This week" value={logs.filter((e) => withinDateFilter(e.timestamp, "7d")).length} icon={CalendarRange} tone="bg-tint-indigo text-ink-indigo" />
        <StatCard label="People" value={new Set(logs.map((e) => e.userId ?? "admin")).size} icon={Users} tone="bg-tint-teal text-ink-teal" />
      </div>

      {/* Filters */}
      <div className="card overflow-hidden mb-5">
        <div className="flex flex-wrap items-center gap-3 px-4 py-3 border-b border-line">
          {/* Search */}
          <div className="relative flex-1 min-w-52">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search actions, details, or users…"
              className="input pl-9"
            />
          </div>

          {/* Date filter */}
          <div className="w-36">
            <Select
              value={dateFilter}
              onChange={(v) => setDateFilter(v as DateFilter)}
              options={DATE_FILTERS.map((f) => ({ value: f.value, label: f.label }))}
            />
          </div>

          {filtered.length !== logs.length && (
            <span className="text-xs text-fg-subtle">
              Showing {filtered.length.toLocaleString()} of {logs.length.toLocaleString()}
            </span>
          )}
        </div>

        {/* Category pills */}
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <Filter className="w-3.5 h-3.5 text-fg-subtle shrink-0" />
          <button
            onClick={() => setCatFilter("all")}
            className={`text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${
              catFilter === "all"
                ? "bg-fg text-surface border-fg"
                : "bg-surface text-fg-muted border-line hover:border-line-strong"
            }`}
          >
            All ({logs.length})
          </button>
          <button
            onClick={() => setCatFilter(catFilter === "notifications" ? "all" : "notifications")}
            className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${
              catFilter === "notifications"
                ? "bg-fg text-surface border-fg"
                : "bg-surface text-fg-subtle border-line hover:border-line-strong hover:text-fg-muted"
            }`}
          >
            <Bell className="w-3 h-3 shrink-0" />
            Notifications ({notifCount})
          </button>
          {ALL_CATEGORIES.filter((c) => (catCounts[c] ?? 0) > 0).map((cat) => {
            const cfg = CATEGORY_CONFIG[cat] ?? CATEGORY_CONFIG.system;
            const CatIcon = cfg.icon;
            const active = catFilter === cat;
            return (
              <button
                key={cat}
                onClick={() => setCatFilter(active ? "all" : cat)}
                className={`inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full border transition-colors ${
                  active
                    ? `${cfg.bg} ${cfg.text} ${cfg.border}`
                    : "bg-surface text-fg-subtle border-line hover:border-line-strong hover:text-fg-muted"
                }`}
              >
                <CatIcon className="w-3 h-3 shrink-0" />
                {cfg.label} ({catCounts[cat] ?? 0})
              </button>
            );
          })}
        </div>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-10 text-center">
            <Layers className="w-5 h-5 text-fg-faint mx-auto mb-3" />
            <p className="text-sm text-fg-muted">
              {logs.length === 0 ? "No activity recorded yet" : "No entries match your filters"}
            </p>
            <p className="text-xs text-fg-subtle mt-1">
              {logs.length === 0
                ? "Actions like adding users, editing projects, and changing settings will appear here"
                : "Try adjusting the search or category filter"}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px]">
              <thead>
                <tr className="border-b border-line bg-surface-2">
                  <th className="text-left text-xs font-medium text-fg-subtle px-4 py-2.5 w-36">Time</th>
                  <th className="text-left text-xs font-medium text-fg-subtle px-4 py-2.5 w-36">User</th>
                  <th className="text-left text-xs font-medium text-fg-subtle px-4 py-2.5 w-32">Category</th>
                  <th className="text-left text-xs font-medium text-fg-subtle px-4 py-2.5">Action &amp; Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filtered.map((entry) => (
                  <LogRow key={entry.id} entry={entry} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
