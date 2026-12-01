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
type Filter = "all" | "access" | "none";

const input = "w-full text-sm bg-surface border border-line rounded-lg px-3 h-9 text-fg placeholder:text-fg-subtle outline-none focus:border-fg transition-colors";

export default function AccountsPage() {
  const { authUser } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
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
      })
      .catch(() => { if (live) { setError("Couldn't load the accounts."); setAccounts([]); } });
    return () => { live = false; };
  }, [version]);

  const reload = () => setVersion((v) => v + 1);
  // Atlantis first, then customers who have access, then the rest by name.
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (accounts ?? [])
      .filter((a) => filter === "all" || a.isHome || (filter === "access" ? a.users > 0 : a.users === 0))
      .filter((a) => !q || a.name.toLowerCase().includes(q) || a.domain.includes(q))
      .sort((a, b) => Number(b.isHome) - Number(a.isHome) || Number(b.users > 0) - Number(a.users > 0) || a.name.localeCompare(b.name));
  }, [accounts, search, filter]);

  if (authUser && !authUser.isStaffAdmin) return null;

  const customers = accounts?.filter((a) => !a.isHome) ?? [];
  const total = customers.length;
  const withAccess = customers.filter((a) => a.users > 0).length;
  const suspended = customers.filter((a) => a.status === "suspended").length;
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
        subtitle="Every RingLogix customer is here. Give one access and their people get their own portal: their numbers, texts, calls and team, and nobody else's."
        actions={
          <button onClick={reload} className="flex items-center gap-2 border border-line bg-surface text-sm font-medium text-fg px-3.5 h-9 rounded-lg hover:bg-surface-3 transition-colors">
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
        }
      />

      {error && <p className="mb-5 text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-6">
        <StatCard label="Customers" value={total} icon={Building2} tone="bg-tint-indigo text-ink-indigo" loading={!accounts} />
        <StatCard label="With access" value={withAccess} icon={CheckCircle2} tone="bg-tint-green text-ink-green" loading={!accounts} />
        <StatCard label="Suspended" value={suspended} icon={PauseCircle} tone="bg-tint-amber text-ink-amber" loading={!accounts} />
        <StatCard label="Customer users" value={people} icon={Users} tone="bg-tint-blue text-ink-blue" loading={!accounts} />
      </div>

      <div className="bg-surface border border-line rounded-xl overflow-hidden">
        <div className="p-3 border-b border-line flex items-center gap-2 flex-wrap">
          <label className="relative block flex-1 min-w-48 max-w-sm">
            <Search className="w-4 h-4 text-fg-subtle absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Search ${total} customers`} className={`${input} pl-9`} />
          </label>
          <span className="inline-flex rounded-lg border border-line p-0.5 bg-surface-2">
            {([["all", "All"], ["access", "With access"], ["none", "No access yet"]] as const).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className={`text-xs font-medium px-2.5 h-7 rounded-md transition-colors ${filter === k ? "bg-surface text-fg shadow-sm" : "text-fg-muted hover:text-fg"}`}
              >
                {label}
              </button>
            ))}
          </span>
        </div>
        {accounts && shown.length === 0 && (
          <p className="px-4 py-10 text-center text-sm text-fg-subtle">
            {search ? "Nothing matches." : "No customers here."}
          </p>
        )}
        <ul className="divide-y divide-line">
          {shown.map((a) => {
            const current = authUser?.account?.id === a.id;
            return (
              <li key={a.id} className="flex items-center gap-3 px-4 py-3 flex-wrap sm:flex-nowrap">
                <span className={`w-9 h-9 rounded-xl flex items-center justify-center text-xs font-semibold shrink-0 ${colourFor(a.name)}`}>{initialsFor(a.name)}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-fg truncate">{a.name}</span>
                    {a.isHome && <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-surface-3 text-fg-muted">Atlantis</span>}
                    {!a.isHome && a.users === 0 && <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-surface-3 text-fg-subtle">No access</span>}
                    {a.status === "suspended" && <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-tint-amber text-ink-amber">Suspended</span>}
                    {current && <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-tint-blue text-ink-blue">Viewing</span>}
                  </span>
                  <span className="block text-xs text-fg-subtle tabular-nums">Domain {a.domain} · {a.users} {a.users === 1 ? "user" : "users"}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {!current && (
                    <button
                      onClick={() => switchAccount(a.isHome ? null : a.id)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium border border-line rounded-lg px-2.5 h-8 text-fg hover:bg-surface-3"
                      data-tip={a.isHome ? "Back to Atlantis" : "See the portal exactly as they do"}
                    >
                      <Eye className="w-3.5 h-3.5" /> {a.isHome ? "Back to Atlantis" : "View as"}
                    </button>
                  )}
                  {!a.isHome && (
                    <>
                      {a.users === 0 ? (
                        <button onClick={() => setInviteFor(a)} className="inline-flex items-center gap-1.5 text-xs font-medium bg-fg text-surface rounded-lg px-2.5 h-8 hover:opacity-90">
                          <UserPlus className="w-3.5 h-3.5" /> Give access
                        </button>
                      ) : (
                        <button onClick={() => setInviteFor(a)} className="inline-flex items-center gap-1.5 text-xs font-medium border border-line rounded-lg px-2.5 h-8 text-fg hover:bg-surface-3">
                          <UserPlus className="w-3.5 h-3.5" /> Add admin
                        </button>
                      )}
                      {(a.users > 0 || a.status === "suspended") && <button
                        disabled={busy === a.id}
                        onClick={() => setStatus(a, a.status === "active" ? "suspend" : "resume")}
                        className={`text-xs font-medium rounded-lg px-2.5 h-8 disabled:opacity-50 ${a.status === "active" ? "text-ink-amber hover:bg-tint-amber" : "text-ink-green hover:bg-tint-green"}`}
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
      </div>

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
          <button onClick={onClose} className="text-sm font-medium text-fg-muted px-3 h-9 rounded-lg hover:bg-surface-3">Cancel</button>
          <button onClick={invite} disabled={saving || !name.trim() || !email.trim()} className="flex items-center gap-2 bg-fg text-surface text-sm font-medium px-4 h-9 rounded-lg hover:opacity-90 disabled:opacity-50">
            {saving ? <RefreshCw className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />} Send invite
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {error && <p className="text-xs rounded-lg px-3 py-2 bg-tint-rose text-ink-rose">{error}</p>}
        <label className="block">
          <span className="block text-[12px] font-medium text-fg-muted mb-1.5">Name</span>
          <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Jane Smith" />
        </label>
        <label className="block">
          <span className="block text-[12px] font-medium text-fg-muted mb-1.5">Email</span>
          <input className={input} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="jane@company.com" />
        </label>
        <div className="rounded-xl bg-surface-2 border border-line px-4 py-3 text-xs text-fg-muted leading-relaxed">
          They get an email to set a password, or can sign in with Microsoft or Google using this address. As the
          account&apos;s administrator they see only {account.name}&apos;s phone system, and decide which pages each of
          their own people can open.
        </div>
      </div>
    </Drawer>
  );
}
