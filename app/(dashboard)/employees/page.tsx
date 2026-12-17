"use client";

import { useState, useEffect } from "react";
import { usePolling } from "@/lib/use-polling";
import { useRouter } from "next/navigation";
import Header from "@/components/layout/Header";
import ExportMenu from "@/components/ui/ExportMenu";
import { subscribeEmployees } from "@/lib/db/employees";
import { formatDate } from "@/lib/utils";
import { Search, Plus, CheckCircle2, Clock, CircleDashed, Send, RefreshCw, LayoutGrid, List, Users, ArrowUpRight, Mail, MapPin, CalendarDays, ChevronRight } from "lucide-react";
import type { Employee, EmployeeStatus } from "@/lib/mock-data";
import AddEmployeeDrawer from "@/components/employees/AddEmployeeDrawer";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast";
import { loginState, sendInvite, type SignInStatus } from "@/lib/invites";
import PersonAvatar from "@/components/ui/PersonAvatar";

const statusConfig: Record<EmployeeStatus, { label: string; bg: string; text: string; dot: string }> = {
  active: {
    label: "Active",
    bg: "bg-tint-green",
    text: "text-ink-green",
    dot: "bg-ink-green",
  },
  remote: {
    label: "Remote",
    bg: "bg-tint-blue",
    text: "text-brand",
    dot: "bg-brand",
  },
  "on-leave": {
    label: "On Leave",
    bg: "bg-tint-amber",
    text: "text-ink-amber",
    dot: "bg-ink-amber",
  },
};

const allStatuses: Array<"All Statuses" | EmployeeStatus> = [
  "All Statuses",
  "active",
  "remote",
  "on-leave",
];

export default function EmployeesPage() {
  const router = useRouter();
  // Painted from the last visit's copy while the live list arrives. Safe to
  // read during the first render: AuthGuard means this never hydrates.
  const { authUser } = useAuth();
  const toast = useToast();
  // Only administrators can send invites (the route checks too).
  const canInvite = Boolean(authUser?.isUnrestricted);
  // Who has actually signed in, from Supabase Auth (server-side read).
  const [logins, setLogins] = useState<Record<string, SignInStatus> | null>(null);
  const [loginsVersion, setLoginsVersion] = useState(0);
  const [inviting, setInviting] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/employees/sign-in-status", { cache: "no-store" });
        const data = await res.json();
        if (alive && res.ok) setLogins(data.users ?? {});
      } catch {
        // Without it the column just says nothing yet.
      }
    })();
    return () => { alive = false; };
  }, [loginsVersion]);
  // Someone accepting their invite turns Pending into Active by itself.
  usePolling(() => setLoginsVersion((v) => v + 1), 30_000);

  async function invite(emp: Employee) {
    setInviting(emp.id);
    const sent = await sendInvite(emp.email);
    setInviting(null);
    if (sent.ok) toast.success(sent.message);
    else toast.error(sent.message);
    setLoginsVersion((v) => v + 1);
  }

  const [employees, setEmployees] = useState<Employee[]>(() => {
    try { return JSON.parse(localStorage.getItem("sc:employees") ?? "[]"); } catch { return []; }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [selectedStatus, setSelectedStatus] = useState<"All Statuses" | EmployeeStatus>(
    "All Statuses"
  );
  // Cards or list, remembered on this computer.
  const [view, setViewState] = useState<"cards" | "list">(() => (localStorage.getItem("users.view") === "list" ? "list" : "cards"));
  const setView = (v: "cards" | "list") => { setViewState(v); try { localStorage.setItem("users.view", v); } catch {} };

  useEffect(() => {
    const unsub = subscribeEmployees((emps) => {
      setEmployees(emps);
      try { localStorage.setItem("sc:employees", JSON.stringify(emps)); } catch {}
    });
    return unsub;
  }, []);

  const exportData = () => ({
    filename: "employees",
    title: "Users",
    headers: ["Name", "Email", "Role", "Access", "Status", "Location", "Start Date"],
    rows: filtered.map((emp) => [
      emp.name, emp.email ?? "", emp.role ?? "", emp.accessRole ?? "", emp.status ?? "",
      emp.location ?? "", emp.startDate ?? "",
    ]),
  });

  const filtered = employees.filter((emp) => {
    const matchesSearch =
      // Fields can be missing on a record added elsewhere; search what's there.
      (emp.name ?? "").toLowerCase().includes(search.toLowerCase()) ||
      (emp.email ?? "").toLowerCase().includes(search.toLowerCase()) ||
      (emp.role ?? "").toLowerCase().includes(search.toLowerCase());
    const matchesStatus =
      selectedStatus === "All Statuses" || emp.status === selectedStatus;
    return matchesSearch && matchesStatus;
  });

  const statusOf = (emp: Employee) =>
    statusConfig[emp.status] ?? statusConfig[String(emp.status ?? "").toLowerCase() as EmployeeStatus] ?? statusConfig.active;
  const loginOf = (emp: Employee) => (logins ? loginState(logins[(emp.email ?? "").toLowerCase()]) : null);
  const signedIn = logins ? employees.filter((e) => loginOf(e) === "active").length : null;
  const invited = logins ? employees.filter((e) => loginOf(e) === "pending").length : null;
  const noLogin = logins ? employees.length - (signedIn ?? 0) - (invited ?? 0) : null;
  const countFor = (s: "All Statuses" | EmployeeStatus) =>
    s === "All Statuses" ? employees.length : employees.filter((e) => (statusConfig[e.status] ? e.status : "active") === s).length;

  return (
    <div>
      <Header
        title="Users"
        subtitle="Your team: who they are, what they can open, and whether they've signed in."
        actions={
          <>
            <ExportMenu data={exportData} disabled={filtered.length === 0} />
            <button onClick={() => setDrawerOpen(true)} className="btn btn-primary">
              <Plus />
              Add user
            </button>
          </>
        }
      />

      {/* ── The team at a glance: one strip, four numbers ── */}
      <div className="card rounded-[18px] grid grid-cols-2 md:grid-cols-4 divide-x divide-line-soft mb-5 overflow-hidden [&>*:nth-child(3)]:max-md:border-l-0 max-md:[&>*:nth-child(n+3)]:border-t max-md:[&>*:nth-child(n+3)]:border-line-soft">
        {[
          { label: "Team members", value: employees.length, dot: "bg-fg" },
          { label: "Signed in", value: signedIn, dot: "bg-ink-green" },
          { label: "Invited, waiting", value: invited, dot: "bg-ink-amber" },
          { label: "No login yet", value: noLogin, dot: "bg-fg-faint" },
        ].map((k) => (
          <div key={k.label} className="px-5 py-4">
            <p className="flex items-center gap-2 text-[12.5px] font-semibold text-fg-muted"><span className={`w-2 h-2 rounded-full ${k.dot}`} />{k.label}</p>
            {k.value === null
              ? <span className="mt-2 block w-10 h-7 rounded-md bg-surface-3 animate-pulse" />
              : <p className="mt-1 font-display text-[28px] font-bold leading-tight text-fg tabular-nums">{k.value}</p>}
          </div>
        ))}
      </div>

      {/* ── Toolbar ── */}
      <div className="flex flex-wrap items-center gap-2.5 mb-4">
        <span className="segmented overflow-x-auto max-w-full">
          {allStatuses.map((st) => (
            <button key={st} type="button" className="segmented-item shrink-0 inline-flex items-center gap-1.5" aria-pressed={selectedStatus === st} onClick={() => setSelectedStatus(st)}>
              {st === "All Statuses" ? "Everyone" : statusConfig[st].label}
              <span className="tabular-nums text-[11.5px] opacity-60">{countFor(st)}</span>
            </button>
          ))}
        </span>
        <div className="flex items-center gap-2 ml-auto w-full sm:w-auto">
          <label className="relative flex-1 sm:w-72 sm:flex-none">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle pointer-events-none" />
            <input type="text" placeholder="Search name, email or role" value={search} onChange={(e) => setSearch(e.target.value)} className="input pl-9" />
          </label>
          <span className="segmented shrink-0" role="group" aria-label="Layout">
            <button type="button" className="segmented-item" aria-pressed={view === "cards"} onClick={() => setView("cards")} aria-label="Cards" data-tip="Cards"><LayoutGrid className="w-4 h-4" /></button>
            <button type="button" className="segmented-item" aria-pressed={view === "list"} onClick={() => setView("list")} aria-label="List" data-tip="List"><List className="w-4 h-4" /></button>
          </span>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card rounded-[18px] px-5 py-14 text-center">
          <span className="w-12 h-12 rounded-full bg-surface-3 flex items-center justify-center mx-auto mb-3"><Users className="w-5 h-5 text-fg-subtle" /></span>
          <p className="text-sm font-medium text-fg-muted">{employees.length === 0 ? "Loading your team…" : "Nobody matches your search."}</p>
        </div>
      ) : view === "cards" ? (
        /* ── Cards: a profile per person ── */
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 gap-4">
          {filtered.map((emp) => {
            const status = statusOf(emp);
            return (
              <article
                key={emp.id}
                onClick={() => router.push(`/employees/${emp.id}`)}
                className="group card rounded-[18px] p-5 cursor-pointer flex flex-col hover:border-line-strong hover:shadow-sm hover:-translate-y-px transition-[border-color,box-shadow,transform]"
              >
                <div className="flex items-start gap-3.5">
                  <span className="relative shrink-0">
                    <PersonAvatar name={emp.name} email={emp.email} avatar={emp.avatar ?? null} gender={emp.gender ?? null} size="lg" tip={false} />
                    <span className={`absolute bottom-0 right-0 w-3.5 h-3.5 rounded-full ring-[3px] ring-surface ${status.dot}`} title={status.label} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-bold text-fg truncate">{emp.name}</p>
                    <p className="text-[13px] text-fg-muted truncate">{emp.role || "No title yet"}</p>
                    <div className="flex flex-wrap items-center gap-1.5 mt-2">
                      <span className="badge badge-neutral">{emp.accessRole ?? "Contributor"}</span>
                      <span className={`badge gap-1.5 ${status.bg} ${status.text}`}><span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />{status.label}</span>
                    </div>
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-fg-faint group-hover:text-brand transition-colors shrink-0" />
                </div>

                <dl className="mt-4 pt-4 border-t border-line-soft grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
                  <dt className="text-fg-subtle flex items-center gap-1.5"><Mail className="w-3.5 h-3.5" />Email</dt>
                  <dd className="text-fg truncate text-right" title={emp.email}>{emp.email || "—"}</dd>
                  <dt className="text-fg-subtle flex items-center gap-1.5"><MapPin className="w-3.5 h-3.5" />Location</dt>
                  <dd className="text-fg truncate text-right">{emp.location || "—"}</dd>
                  <dt className="text-fg-subtle flex items-center gap-1.5"><CalendarDays className="w-3.5 h-3.5" />Started</dt>
                  <dd className="text-fg text-right tabular-nums">{emp.startDate ? formatDate(emp.startDate) : "—"}</dd>
                </dl>

                <div className="mt-4 pt-3.5 border-t border-line-soft" onClick={(e) => e.stopPropagation()}>
                  <LoginCell
                    state={loginOf(emp)}
                    info={logins?.[(emp.email ?? "").toLowerCase()]}
                    canInvite={canInvite}
                    busy={inviting === emp.id}
                    onInvite={() => invite(emp)}
                  />
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* ── List: the compact table ── */
        <section className="card rounded-[18px] overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-180">
              <thead>
                <tr className="border-b border-line-soft">
                  {["Person", "Access", "Status", "Login", "Location", "Started"].map((h) => (
                    <th key={h} className="text-left text-[11.5px] font-semibold uppercase tracking-[0.06em] text-fg-subtle px-5 py-3">{h}</th>
                  ))}
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {filtered.map((emp) => {
                  const status = statusOf(emp);
                  return (
                    <tr key={emp.id} className="group hover:bg-surface-2 cursor-pointer transition-colors" onClick={() => router.push(`/employees/${emp.id}`)}>
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-3">
                          <PersonAvatar name={emp.name} email={emp.email} avatar={emp.avatar ?? null} gender={emp.gender ?? null} size="md" tip={false} />
                          <div className="min-w-0 max-w-[16rem]">
                            <p className="text-sm font-semibold text-fg truncate">{emp.name}</p>
                            <p className="text-xs text-fg-subtle truncate">{emp.role || emp.email}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-5 py-3"><span className="badge badge-neutral">{emp.accessRole ?? "Contributor"}</span></td>
                      <td className="px-5 py-3"><span className={`badge gap-1.5 ${status.bg} ${status.text}`}><span className={`w-1.5 h-1.5 rounded-full ${status.dot}`} />{status.label}</span></td>
                      <td className="px-5 py-3" onClick={(e) => e.stopPropagation()}>
                        <LoginCell state={loginOf(emp)} info={logins?.[(emp.email ?? "").toLowerCase()]} canInvite={canInvite} busy={inviting === emp.id} onInvite={() => invite(emp)} />
                      </td>
                      <td className="px-5 py-3"><span className="block text-sm text-fg-muted truncate max-w-[10rem]">{emp.location || "—"}</span></td>
                      <td className="px-5 py-3"><span className="text-sm text-fg-muted whitespace-nowrap tabular-nums">{formatDate(emp.startDate)}</span></td>
                      <td className="px-3 py-3"><ChevronRight className="w-4 h-4 text-fg-faint group-hover:text-fg-muted" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {filtered.length > 0 && (
        <p className="mt-3 px-1 text-xs text-fg-subtle">Showing {filtered.length} of {employees.length} {employees.length === 1 ? "person" : "people"}</p>
      )}

      <AddEmployeeDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onAdded={() => setLoginsVersion((v) => v + 1)}
      />
    </div>
  );
}

/**
 * Whether this person can actually get in: signed in at least once, invited
 * and still pending, or never invited.
 */
function LoginCell({
  state, info, canInvite, busy, onInvite,
}: {
  state: ReturnType<typeof loginState> | null;
  info?: SignInStatus;
  canInvite: boolean;
  busy: boolean;
  onInvite: () => void;
}) {
  // Taken once per row; "2h ago" doesn't need to tick.
  const [now] = useState(() => Date.now());
  if (state === null) return <span className="inline-block w-24 h-5 rounded-md bg-surface-3 animate-pulse" />;
  // "2h ago", "Nov 22": short enough to sit on the same line as the status.
  const since = (iso: string | null | undefined) => {
    if (!iso) return "";
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return "";
    const m = Math.round((now - ms) / 60_000);
    if (m < 60) return m <= 1 ? "just now" : `${m}m ago`;
    if (m < 60 * 24) return `${Math.round(m / 60)}h ago`;
    if (m < 60 * 24 * 7) return `${Math.round(m / 1440)}d ago`;
    return new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
  };
  const pill = (tone: string, Icon: typeof CheckCircle2, text: string) => (
    <span className={`badge ${tone}`}>
      <Icon className="w-3 h-3" /> {text}
    </span>
  );
  const action = (label: string) =>
    canInvite && (
      <button
        onClick={onInvite}
        disabled={busy}
        className="btn btn-sm btn-secondary"
      >
        {busy ? <RefreshCw className="animate-spin" /> : <Send />}
        {busy ? "Sending" : label}
      </button>
    );

  return (
    <div className="flex items-center gap-2 whitespace-nowrap">
      {state === "active" ? (
        <>
          {pill("badge-green", CheckCircle2, "Signed in")}
          {info?.lastSignInAt && <span className="text-[11px] text-fg-subtle" title={new Date(info.lastSignInAt).toLocaleString()}>{since(info.lastSignInAt)}</span>}
        </>
      ) : state === "pending" ? (
        <>
          {pill("badge-amber", Clock, "Invited")}
          {info?.invitedAt && <span className="text-[11px] text-fg-subtle">{since(info.invitedAt)}</span>}
          {action("Resend")}
        </>
      ) : (
        <>
          {pill("badge-neutral", CircleDashed, "No login")}
          {action("Invite")}
        </>
      )}
    </div>
  );
}
