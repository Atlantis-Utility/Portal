"use client";

import { useEffect, useMemo, useState } from "react";
import { Building2, CheckCircle2, PauseCircle, Users, Search, Eye, UserPlus, RefreshCw } from "lucide-react";
import Header from "@/components/layout/Header";
import StatCard from "@/components/ui/StatCard";
import Drawer from "@/components/ui/Drawer";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/lib/toast";
import { useConfirm } from "@/lib/confirm";
import { switchAccount } from "@/components/layout/AccountSwitcher";
import { colourFor, initialsFor } from "@/components/messages/Avatar";

/**
 * Customer accounts (Atlantis administrators only; the API checks too).
 *
 * An account is one RingLogix domain, and every customer in RingLogix is
 * already listed. Giving one access means inviting its administrator: that
 * person signs in, sees only their own phone system, and runs their own
 * team from the Users page.
 */

interface Account {
  id: string;
  name: string;
  domain: string;
  isHome: boolean;
  status: "active" | "suspended";
  users: number;
  createdAt: string;
}
type Filter = "all" | "access" | "none" | "suspended";

const input = "input";

export default function AccountsPage() {
  const { authUser } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  // Closed customers (no phone numbers or users left on the phone system), left out.
  const [hidden, setHidden] = useState(0);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [inviteFor, setInviteFor] = useState<Account | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    fetch("/api/accounts", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) { setError(b.error ?? "Couldn't load the accounts."); setAccounts([]); return; }
        setError("");
        setAccounts(b.accounts ?? []);
        setHidden(Number(b.hidden) || 0);
      })
      .catch(() => { if (live) { setError("Couldn't load the accounts."); setAccounts([]); } });
    return () => { live = false; };
  }, [version]);

  const reload = () => setVersion((v) => v + 1);
  // Atlantis first, then customers who have access, then the rest by name.
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (accounts ?? [])
      // Only open accounts are listed; suspended ones have their own view
      // (the Suspended card), where they can be resumed.
      .filter((a) => (filter === "suspended" ? a.status === "suspended" : a.status !== "suspended"))
      .filter((a) => filter === "all" || filter === "suspended" || a.isHome || (filter === "access" ? a.users > 0 : a.users === 0))
      .filter((a) => !q || a.name.toLowerCase().includes(q) || a.domain.includes(q))
      .sort((a, b) => Number(b.isHome) - Number(a.isHome) || Number(b.users > 0) - Number(a.users > 0) || a.name.localeCompare(b.name));
  }, [accounts, search, filter]);

  if (authUser && !authUser.isStaffAdmin) return null;

  const everyone = accounts?.filter((a) => !a.isHome) ?? [];
  const suspended = everyone.filter((a) => a.status === "suspended").length;
  // The counts are of open accounts only, like the list.
  const customers = everyone.filter((a) => a.status !== "suspended");
  const total = customers.length;
  const withAccess = customers.filter((a) => a.users > 0).length;
  const people = customers.reduce((n, a) => n + a.users, 0);

  async function setStatus(a: Account, to: "suspend" | "resume") {
    if (to === "suspend") {
      const ok = await confirm({
        title: `Suspend ${a.name}?`,
        description: "Their people are signed out of the portal and scheduled texts stop. Nothing in their phone system changes, and you can resume any time.",
        confirmLabel: "Suspend",
        variant: "warning",
      });
      if (!ok) return;
    }
    setBusy(a.id);
    const r = await fetch(`/api/accounts/${a.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: to }) });
    setBusy(null);
    if (!r.ok) { toast.error((await r.json().catch(() => ({}))).error ?? "Couldn't change that."); return; }
    toast.success(to === "suspend" ? `${a.name} is suspended.` : `${a.name} is active again.`);
    reload();
  }

  return (
    <div>
      <Header
        title="Accounts"
        subtitle="Every phone-system customer is here. Give one access and their people get their own portal: their numbers, texts, calls and team, and nobody else's."
        actions={
          <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh">
            <RefreshCw />
          </button>
        }
      />

      {error && <p className="mb-5 text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-5">
        <StatCard label="Customers" value={total} icon={Building2} tone="bg-tint-indigo text-ink-indigo" loading={!accounts} onClick={() => setFilter("all")} active={filter === "all"} />
        <StatCard label="With access" value={withAccess} icon={CheckCircle2} tone="bg-tint-green text-ink-green" loading={!accounts} onClick={() => setFilter("access")} active={filter === "access"} />
        <StatCard label="Suspended" value={suspended} icon={PauseCircle} tone="bg-tint-amber text-ink-amber" loading={!accounts} onClick={() => setFilter(filter === "suspended" ? "all" : "suspended")} active={filter === "suspended"} hint={filter === "suspended" ? "Showing these · click to go back" : undefined} />
        <StatCard label="Customer users" value={people} icon={Users} tone="bg-tint-blue text-ink-blue" loading={!accounts} />
      </div>

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-line">
          <span className="segmented">
            {([["all", "All"], ["access", "With access"], ["none", "No access yet"], ...(suspended ? [["suspended", "Suspended"]] : [])] as Array<[Filter, string]>).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                aria-pressed={filter === k}
                className="segmented-item"
              >
                {label}
              </button>
            ))}
          </span>
          <label className="relative block ml-auto">
            <Search className="w-4 h-4 text-fg-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${total} customers`} className={`${input} h-8 w-64 pl-8`} />
          </label>
        </div>
        {accounts && shown.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-fg-muted">
            {search ? "Nothing matches." : "No customers here."}
          </p>
        )}
        <ul className="divide-y divide-line">
          {shown.map((a) => {
            const current = authUser?.account?.id === a.id;
            return (
              <li key={a.id} className="flex items-center gap-3 px-4 py-3 flex-wrap sm:flex-nowrap hover:bg-surface-2 transition-colors">
                <span className={`w-9 h-9 rounded-lg flex items-center justify-center text-xs font-semibold shrink-0 ${colourFor(a.name)}`}>{initialsFor(a.name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-fg truncate">{a.name}</span>
                    {a.isHome && <span className="badge badge-blue">Atlantis</span>}
                    {!a.isHome && a.users === 0 && <span className="badge badge-neutral">No access</span>}
                    {a.status === "suspended" && <span className="badge badge-amber">Suspended</span>}
                    {current && <span className="badge badge-blue">Viewing</span>}
                  </span>
                  <span className="block text-xs text-fg-subtle tabular-nums">Domain {a.domain} · {a.users} {a.users === 1 ? "user" : "users"}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {!current && (
                    <button
                      onClick={() => switchAccount(a.isHome ? null : a.id)}
                      className="btn btn-sm btn-secondary"
                      data-tip={a.isHome ? "Back to Atlantis" : "See the portal exactly as they do"}
                    >
                      <Eye /> {a.isHome ? "Back to Atlantis" : "View as"}
                    </button>
                  )}
                  {!a.isHome && (
                    <>
                      {a.users === 0 ? (
                        <button onClick={() => setInviteFor(a)} className="btn btn-sm btn-primary">
                          <UserPlus /> Give access
                        </button>
                      ) : (
                        <button onClick={() => setInviteFor(a)} className="btn btn-sm btn-secondary">
                          <UserPlus /> Add admin
                        </button>
                      )}
                      {(a.users > 0 || a.status === "suspended") && <button
                        disabled={busy === a.id}
                        onClick={() => setStatus(a, a.status === "active" ? "suspend" : "resume")}
                        className={`btn btn-sm btn-ghost ${a.status === "active" ? "text-ink-amber hover:text-ink-amber hover:bg-tint-amber" : "text-ink-green hover:text-ink-green hover:bg-tint-green"}`}
                      >
                        {a.status === "active" ? "Suspend" : "Resume"}
                      </button>}
                    </>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {accounts && accounts.length > 0 && (
          <div className="px-4 py-2.5 border-t border-line text-xs text-fg-subtle">
            Showing {shown.length} of {filter === "suspended" ? suspended : customers.length + 1}{filter !== "suspended" && suspended > 0 && ` open accounts · ${suspended} suspended not listed`}
            {hidden > 0 && ` · ${hidden} closed ${hidden === 1 ? "customer" : "customers"} hidden (no phone numbers or users left)`}
          </div>
        )}
      </section>

      <InviteDrawer account={inviteFor} onClose={() => setInviteFor(null)} onDone={() => { setInviteFor(null); reload(); }} />
    </div>
  );
}

function InviteDrawer({ account, onClose, onDone }: { account: Account | null; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  if ((account?.id ?? null) !== shown) {
    setShown(account?.id ?? null);
    setName(""); setEmail(""); setError("");
  }
  if (!account) return null;

  async function invite() {
    if (!account) return;
    setSaving(true);
    setError("");
    const r = await fetch(`/api/accounts/${account.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: "invite_admin", name, email }) });
    const b = await r.json().catch(() => ({}));
    setSaving(false);
    if (!r.ok) { setError(b.error ?? "Couldn't add them."); return; }
    if (b.invited) toast.success(`Invite sent to ${email}.`);
    else toast.error(`${name} was added, but ${b.warning ?? "the email didn't go out"} Resend it from their Users page.`);
    onDone();
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={account.users === 0 ? "Give access" : "Add an administrator"}
      subtitle={account.name}
      footer={
        <div className="flex items-center justify-end gap-2">
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button onClick={invite} disabled={saving || !name.trim() || !email.trim()} className="btn btn-primary">
            {saving ? <RefreshCw className="animate-spin" /> : <UserPlus />} Send invite
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {error && <p className="text-xs rounded-lg px-3 py-2 bg-tint-rose text-ink-rose">{error}</p>}
        <label className="block">
          <span className="field-label">Name</span>
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Smith" />
        </label>
        <label className="block">
          <span className="field-label">Email</span>
          <input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jane@company.com" />
        </label>
        <div className="rounded-lg bg-surface-2 border border-line px-4 py-3 text-xs text-fg-muted leading-relaxed">
          They get an email to set a password, or can sign in with Microsoft or Google using this address. As the
          account&apos;s administrator they see only {account.name}&apos;s phone system, and decide which pages each of
          their own people can open.
        </div>
      </div>
    </Drawer>
  );
}
