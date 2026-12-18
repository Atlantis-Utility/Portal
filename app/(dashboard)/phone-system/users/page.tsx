"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Search, RefreshCw, UserPlus, Voicemail, ChevronRight, Users as UsersIcon } from "lucide-react";
import { usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import UserDrawer, { type PbxUser } from "@/components/pbx/UserDrawer";
import { colourFor, initialsFor } from "@/components/messages/Avatar";
import { formatPhone } from "@/lib/utils";

import { SectionTitle, ListSkeleton, EmptyState, Summary } from "@/components/pbx/ui";
/** Every extension on the phone system; click one to edit it. */

type Filter = "person" | "queue" | "attendant" | "system" | "all";
const FILTERS: Array<[Filter, string]> = [["person", "People"], ["queue", "Queues"], ["attendant", "Attendants"], ["system", "Other"], ["all", "All"]];

export default function PbxUsersPage() {
  const { query } = usePbx();
  const { data, error, reload } = usePbxData<{ users: PbxUser[]; roles: string[] }>("/api/pbx/users");
  const [filter, setFilter] = useState<Filter>("person");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const users = useMemo(() => data?.users ?? [], [data]);
  const counts = useMemo(() => users.reduce((m, u) => ({ ...m, [u.kind]: (m[u.kind] ?? 0) + 1 }), {} as Record<string, number>), [users]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users
      .filter((u) => filter === "all" || u.kind === filter)
      .filter((u) => !q || u.user.includes(q) || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q) || u.callerIdNumber.includes(q.replace(/\D/g, "") || "~"));
  }, [users, filter, search]);
  const people = useMemo(() => users.filter((u) => u.kind === "person").map((u) => ({ user: u.user, name: u.name })), [users]);
  const queues = useMemo(() => users.filter((u) => u.kind === "queue").map((u) => ({ user: u.user, name: u.name })), [users]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SectionTitle icon={UsersIcon} title="Users" description="Extensions: profile, caller ID, voicemail, forwarding and devices." />
        <div className="flex items-center gap-2">
          <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
          <Link href={`/phone-system/phones?${query}`} className="btn btn-primary"><UserPlus /> New person</Link>
        </div>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      <Summary loading={!data} items={[
        { label: "People", value: counts.person ?? 0, onClick: () => setFilter("person") },
        { label: "Queues", value: counts.queue ?? 0, onClick: () => setFilter("queue") },
        { label: "Menus", value: counts.attendant ?? 0, onClick: () => setFilter("attendant") },
        { label: "Voicemail on", value: users.filter((u) => u.kind === "person" && u.voicemail).length, hint: "people with a mailbox" },
      ]} />

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-line">
          <span className="segmented overflow-x-auto max-w-full">
            {FILTERS.map(([k, l]) => (
              <button key={k} type="button" className="segmented-item whitespace-nowrap" aria-pressed={filter === k} onClick={() => setFilter(k)}>
                {l}{k !== "all" && counts[k] ? <span className="ml-1 text-fg-subtle tabular-nums">{counts[k]}</span> : null}
              </button>
            ))}
          </span>
          <label className="relative block ml-auto w-full sm:w-64">
            <Search className="w-4 h-4 text-fg-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, extension, email" className="input h-8 pl-8" />
          </label>
        </div>

        {!data && !error && <ListSkeleton />}
        {data && shown.length === 0 && <EmptyState icon={UsersIcon}>{search ? "Nothing matches." : "None here."}</EmptyState>}

        <ul className="divide-y divide-line">
          {shown.map((u) => (
            <li key={u.user}>
              <button type="button" onClick={() => setOpen(u.user)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 transition-colors">
                <span className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${colourFor(u.name || u.user)}`}>{initialsFor(u.name || u.user)}</span>
                <span className="w-14 shrink-0 text-sm font-semibold text-fg tabular-nums">{u.user}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-fg truncate">{u.name || "No name"}</span>
                  <span className="block text-xs text-fg-subtle truncate">{[u.role, u.email].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="hidden md:block w-40 shrink-0 text-xs text-fg-muted tabular-nums truncate">{u.callerIdNumber ? formatPhone(u.callerIdNumber) : "-"}</span>
                <span className="hidden sm:flex w-24 shrink-0 justify-end">
                  {u.kind === "person" && (u.voicemail ? <span className="badge badge-neutral"><Voicemail className="w-3 h-3" /> On</span> : <span className="badge badge-amber">No voicemail</span>)}
                </span>
                <ChevronRight className="w-4 h-4 text-fg-subtle shrink-0" />
              </button>
            </li>
          ))}
        </ul>
        {data && <div className="px-4 py-2.5 border-t border-line text-xs text-fg-subtle">Showing {shown.length} of {users.length} extensions</div>}
      </section>

      <UserDrawer user={open} onClose={() => setOpen(null)} onChanged={reload} people={people} queues={queues} roles={data?.roles ?? []} />
    </div>
  );
}
