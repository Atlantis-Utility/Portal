"use client";

import { useEffect, useState } from "react";
import { usePolling } from "@/lib/use-polling";
import {
  Plug, RefreshCw, CheckCircle2, AlertCircle, Clock, Play, Pause, Trash2, Pencil, X, Copy,
  ChevronDown, Send, Link2, KeyRound, Search,
  Webhook,
} from "lucide-react";
import Header from "@/components/layout/Header";
import Overlay from "@/components/ui/Overlay";
import { useToast } from "@/lib/toast";
import { useConfirm } from "@/lib/confirm";
import {
  OUTGOING_EVENTS, PROVIDERS, providerById,
  type IntegrationEvent, type IntegrationView, type Provider, type ProviderCategory,
} from "@/lib/integrations/catalog";
import { showTime } from "@/lib/workflows/schedule";
import { useAuth } from "@/lib/auth-context";

const CATEGORIES: ProviderCategory[] = ["Messaging", "CRM", "Spreadsheets", "Webhooks & automation", "Scheduling", "Billing"];

/**
 * Integrations: other systems connected to this one.
 *
 * Connect with a key or a link, test it, sync it, and see what it did.
 * Credentials go to the server and are never shown again; this page only
 * learns whether one is saved.
 */
export default function IntegrationsPage() {
  const toast = useToast();
  const confirm = useConfirm();
  const [list, setList] = useState<IntegrationView[] | null>(null);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<{ provider: Provider; existing: IntegrationView | null } | null>(null);
  const [hookUrl, setHookUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [cat, setCat] = useState<"All" | ProviderCategory>("All");
  const [q, setQ] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/integrations");
        const data = await res.json();
        if (!alive) return;
        if (!res.ok) throw new Error(data.error ?? "Couldn't load integrations");
        setList(data.integrations ?? []);
        setError("");
      } catch (e) {
        if (alive) setError(e instanceof Error ? e.message : "Couldn't load integrations");
      }
    })();
    return () => { alive = false; };
  }, [version]);

  const reload = () => setVersion((v) => v + 1);
  // Syncs finish on the server's timer; show them without a reload.
  usePolling(reload, 15_000);

  async function act(item: IntegrationView, what: string) {
    if (what === "delete") {
      const ok = await confirm({
        title: `Remove ${item.name}?`,
        description: "It's disconnected, its saved credential is deleted, and the contacts it brought in are removed from this app. Nothing is changed in the other system.",
        confirmLabel: "Remove",
      });
      if (!ok) return;
    }
    if (what === "new_hook_url") {
      const ok = await confirm({
        title: "Make a new URL?",
        description: "The current URL stops working straight away. Anything sending to it has to be given the new one.",
        confirmLabel: "Make new URL",
      });
      if (!ok) return;
    }
    setBusy(item.id);
    try {
      const res = await fetch(`/api/integrations/${item.id}`, what === "delete"
        ? { method: "DELETE" }
        : { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: what }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "That didn't work");
      if (what === "new_hook_url") setHookUrl(data.hookUrl);
      else if ("ok" in data && "message" in data) (data.ok ? toast.success : toast.error)(data.message);
      else toast.success(what === "delete" ? "Removed." : what === "enable" ? "Switched on." : "Switched off.");
      reload();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "That didn't work");
    } finally {
      setBusy(null);
    }
  }

  const connected = list ?? [];
  const attention = connected.filter((i) => i.enabled && i.lastStatus === "error").length;
  const synced = connected.reduce((n, i) => n + (i.contactCount ?? 0), 0);
  const connectedIds = new Set(connected.map((i) => i.provider));
  const catalog = PROVIDERS
    .filter((p) => cat === "All" || p.category === cat)
    .filter((p) => !q.trim() || `${p.label} ${p.category} ${p.blurb}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((x, y) => Number(y.available) - Number(x.available));

  return (
    <div>
      <Header
        title="Integrations"
        subtitle="Connect the tools your team already uses. Contacts and activity stay in sync automatically."
      />

      {error && (
        <div className="card py-10 px-5 text-center mb-5">
          <AlertCircle className="w-5 h-5 text-ink-rose mx-auto mb-3" />
          <p className="text-sm text-fg mb-1">Integrations couldn&apos;t be loaded</p>
          <p className="text-xs text-fg-subtle">{error}</p>
        </div>
      )}

      <div className="space-y-8">
      {/* ── At a glance ── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {[
          { label: "Connected", value: connected.length, hint: connected.length === 1 ? "integration" : "integrations", Icon: Plug, tone: "bg-brand-tint text-brand-strong" },
          { label: "Need attention", value: attention, hint: attention ? "last sync failed" : "all running normally", Icon: attention ? AlertCircle : CheckCircle2, tone: attention ? "bg-tint-rose text-ink-rose" : "bg-tint-green text-ink-green" },
          { label: "Contacts synced", value: synced, hint: "from connected tools", Icon: RefreshCw, tone: "bg-tint-blue text-ink-blue" },
        ].map((t) => (
          <div key={t.label} className="card p-5 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-fg-muted">{t.label}</p>
              <p className="font-display text-[30px] font-bold text-fg tabular-nums leading-tight mt-1">{list === null ? "–" : t.value.toLocaleString()}</p>
              <p className="text-[12px] text-fg-subtle mt-0.5">{t.hint}</p>
            </div>
            <span className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${t.tone}`}><t.Icon className="w-[18px] h-[18px]" /></span>
          </div>
        ))}
      </div>

      {/* ── Connected ── */}
      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h2 className="font-display text-[17px] font-bold text-fg">Your integrations</h2>
          {connected.length > 0 && <p className="text-[12px] text-fg-subtle">Select one to see its recent activity</p>}
        </div>
        {list === null && !error ? (
          <div className="card divide-y divide-line">
            {[0, 1].map((i) => (
              <div key={i} className="flex items-center gap-3 p-4">
                <span className="w-10 h-10 rounded-xl bg-surface-3 animate-pulse" />
                <span className="flex-1 space-y-1.5"><span className="block h-3 w-40 rounded bg-surface-3 animate-pulse" /><span className="block h-2.5 w-64 rounded bg-surface-3 animate-pulse" /></span>
              </div>
            ))}
          </div>
        ) : connected.length === 0 ? (
          <div className="card py-12 px-5 text-center">
            <span className="w-12 h-12 rounded-full bg-brand-tint text-brand-strong flex items-center justify-center mx-auto mb-3"><Plug className="w-5 h-5" /></span>
            <p className="text-sm font-semibold text-fg">No integrations connected</p>
            <p className="text-[13px] text-fg-muted mt-1">Choose a tool from the directory below to get started.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {connected.map((item) => (
              <Connected
                key={item.id}
                item={item}
                busy={busy === item.id}
                onAct={(what) => act(item, what)}
                onEdit={() => {
                  const p = providerById(item.provider);
                  if (p) setEditing({ provider: p, existing: item });
                }}
              />
            ))}
          </div>
        )}
      </section>

      {/* ── Directory ── */}
      <section>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
          <h2 className="font-display text-[17px] font-bold text-fg">Directory</h2>
          <div className="flex flex-col sm:flex-row gap-2 sm:items-center min-w-0">
            <div className="segmented overflow-x-auto max-w-full">
              {(["All", ...CATEGORIES] as const).map((c) => (
                <button key={c} type="button" onClick={() => setCat(c)} aria-pressed={cat === c} className="segmented-item shrink-0 whitespace-nowrap">{c}</button>
              ))}
            </div>
            <label className="relative sm:w-56">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-fg-subtle pointer-events-none" />
              <input className="input pl-9" placeholder="Search integrations" aria-label="Search integrations" value={q} onChange={(e) => setQ(e.target.value)} />
            </label>
          </div>
        </div>
        {catalog.length === 0 ? (
          <div className="card py-10 text-center text-sm text-fg-muted">No integrations match your search.</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {catalog.map((p) => p.personal ? <TeamsCard key={p.id} provider={p} /> : (
              <div key={p.id} className={`card p-5 flex flex-col gap-3 transition-[border-color,box-shadow] ${p.available ? "hover:border-line-strong hover:shadow-sm" : ""}`}>
                <div className="flex items-start gap-3">
                  <ProviderMark id={p.id} label={p.label} />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-semibold text-fg truncate">{p.label}</p>
                    <p className="text-[12px] text-fg-subtle">{p.category}</p>
                  </div>
                  {connectedIds.has(p.id)
                    ? <span className="badge badge-green shrink-0">Connected</span>
                    : !p.available && <span className="badge badge-neutral shrink-0">Planned</span>}
                </div>
                <p className="text-[13px] text-fg-muted leading-relaxed flex-1">{p.blurb}</p>
                {p.available && (
                  <div className="pt-3 border-t border-line-soft">
                    <button onClick={() => setEditing({ provider: p, existing: null })} className="btn btn-sm btn-secondary">
                      <Link2 /> {connectedIds.has(p.id) ? "Add another" : "Connect"}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
      </div>

      {editing && (
        <ConnectForm
          provider={editing.provider}
          existing={editing.existing}
          onClose={() => setEditing(null)}
          onSaved={(url) => {
            setEditing(null);
            if (url) setHookUrl(url);
            reload();
          }}
        />
      )}

      {hookUrl && <HookUrl url={hookUrl} onClose={() => setHookUrl(null)} />}
    </div>
  );
}

// ── A tool's mark: its initials on a tint, consistent per tool ──────────

const MARK_TONES = ["bg-tint-blue text-ink-blue", "bg-tint-green text-ink-green", "bg-tint-violet text-ink-violet", "bg-tint-amber text-ink-amber", "bg-tint-teal text-ink-teal", "bg-tint-rose text-ink-rose", "bg-tint-indigo text-ink-indigo", "bg-tint-cyan text-ink-cyan"];
const MARK_FIXED: Record<string, string> = {
  teams: "bg-tint-indigo text-ink-indigo", whatsapp: "bg-tint-green text-ink-green", hubspot: "bg-tint-orange text-ink-orange",
  google_sheets: "bg-tint-green text-ink-green", zoho: "bg-tint-rose text-ink-rose", webhook_in: "bg-brand-tint text-brand-strong", webhook_out: "bg-brand-tint text-brand-strong",
};

// Official brand marks (public/integrations): Simple Icons (CC0) in each
// brand's own colour; Teams and Salesforce from the brands' published logos.
// Anything without one keeps its initials.
const LOGOS = new Set([
  "teams", "whatsapp", "hubspot", "google_sheets", "zoho", "salesforce",
  "airtable", "calendly", "quickbooks", "stripe", "zapier", "make", "n8n",
]);

function ProviderMark({ id, label, size = "md" }: { id: string; label: string; size?: "sm" | "md" }) {
  const box = size === "sm" ? "w-9 h-9" : "w-10 h-10";
  if (LOGOS.has(id)) {
    return (
      <span className={`${box} rounded-xl flex items-center justify-center shrink-0 bg-white ring-1 ring-inset ring-line`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`/integrations/${id}.svg`} alt={`${label} logo`} className={size === "sm" ? "w-5 h-5" : "w-[22px] h-[22px]"} />
      </span>
    );
  }
  if (id.startsWith("webhook")) {
    return (
      <span className={`${box} rounded-xl flex items-center justify-center shrink-0 bg-brand-tint text-brand-strong ring-1 ring-inset ring-black/5`}>
        <Webhook className="w-[18px] h-[18px]" />
      </span>
    );
  }
  const tone = MARK_FIXED[id] ?? MARK_TONES[[...id].reduce((h, c) => h + c.charCodeAt(0), 0) % MARK_TONES.length];
  const words = label.replace(/[^A-Za-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const initials = (words.length > 1 ? words[0][0] + words[1][0] : label.slice(0, 2)).toUpperCase();
  return (
    <span className={`${box} ${size === "sm" ? "text-[12px]" : "text-[13px]"} rounded-xl flex items-center justify-center font-display font-bold shrink-0 ring-1 ring-inset ring-black/5 ${tone}`}>
      {initials}
    </span>
  );
}

// ── Teams: each person connects their own ───────────────────────────────

function TeamsCard({ provider }: { provider: Provider }) {
  const { authUser } = useAuth();
  // Atlantis administrators can approve Teams for the whole company at once.
  const canApproveAll = Boolean(authUser?.isStaffAdmin && authUser.account?.isHome);
  // Back from Microsoft's approval page: say how it went.
  // Read after the first render (with the status), so server and browser render alike.
  const [approval, setApproval] = useState("");
  const [status, setStatus] = useState<{ connected: boolean; email?: string; reason?: string; error?: string } | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch("/api/teams/status");
        const data = await res.json().catch(() => ({}));
        if (!alive) return;
        setApproval(new URLSearchParams(window.location.search).get("teams") ?? "");
        setStatus(res.ok ? data : { connected: false, error: data.error ?? "Couldn't check Teams." });
      } catch {
        if (alive) setStatus({ connected: false, error: "Couldn't check Teams." });
      }
    })();
    return () => { alive = false; };
  }, []);

  return (
    <div className="card p-5 flex flex-col gap-3 hover:border-line-strong hover:shadow-sm transition-[border-color,box-shadow]">
      <div className="flex items-start gap-3">
        <ProviderMark id={provider.id} label={provider.label} />
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-fg truncate">{provider.label}</p>
          <p className="text-[12px] text-fg-subtle">{provider.category} · personal</p>
        </div>
        {status?.connected
          ? <span className="badge badge-green shrink-0">Connected</span>
          : <span className="badge badge-neutral shrink-0">Per person</span>}
      </div>
      <p className="text-[13px] text-fg-muted leading-relaxed flex-1">{provider.blurb}</p>
      {approval === "approved" && <p className="text-[12px] text-ink-green mt-3">Approved for the whole organisation. Staff won&apos;t be asked for permission again.</p>}
      {approval === "not-approved" && <p className="text-[12px] text-ink-rose mt-3">The approval wasn&apos;t recorded. It must be granted by a Microsoft 365 administrator.</p>}
      {approval === "error" && <p className="text-[12px] text-ink-rose mt-3">The connection wasn&apos;t completed. Please try again.</p>}
      {status === null ? (
        <p className="text-[12px] text-fg-subtle mt-3 inline-flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Checking…</p>
      ) : status.connected ? (
        <div className="mt-3 space-y-2">
          <p className="text-[12px] text-fg-muted inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 text-ink-green" /> Your chats appear in Messages{status.email ? ` (${status.email})` : ""}.
          </p>
          <div className="flex gap-1.5">
            <a href="/messages" className="btn btn-sm btn-secondary"><Send /> Open Messages</a>
            <a href="/api/outlook-calendar/connect?next=integrations" className="btn btn-sm btn-ghost">Reconnect</a>
          </div>
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {status.error && <p className="text-[12px] text-ink-rose">{status.error}</p>}
          <a href="/api/outlook-calendar/connect?next=integrations" className="btn btn-sm btn-secondary self-start">
            <Link2 /> Connect with Microsoft
          </a>
          <p className="text-[11px] text-fg-subtle">Microsoft will ask once for permission to read and send your chats.</p>
        </div>
      )}
      {canApproveAll && (
        <div className="mt-3 pt-3 border-t border-line-soft">
          <a href="/api/teams/admin-consent" className="btn btn-sm btn-ghost -ml-2">
            <KeyRound /> Approve for the whole organisation
          </a>
          <p className="text-[11px] text-fg-subtle">For Microsoft 365 administrators. Grants access once for all staff so no one is prompted or blocked. Each person still sees only their own chats.</p>
        </div>
      )}
    </div>
  );
}

// ── One connected integration ────────────────────────────────────────────

function Connected({
  item, busy, onAct, onEdit,
}: {
  item: IntegrationView;
  busy: boolean;
  onAct: (what: string) => void;
  onEdit: () => void;
}) {
  const provider = providerById(item.provider);
  const [open, setOpen] = useState(false);
  const [events, setEvents] = useState<IntegrationEvent[] | null>(null);

  async function toggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      try {
        const res = await fetch(`/api/integrations/${item.id}`);
        const data = await res.json();
        setEvents(res.ok ? data.events ?? [] : []);
      } catch {
        setEvents([]);
      }
    }
  }

  const status = !item.enabled
    ? { icon: Pause, text: "Paused", badge: "badge-neutral" }
    : item.lastStatus === "error"
      ? { icon: AlertCircle, text: "Sync failed", badge: "badge-rose" }
      : item.lastStatus === "ok"
        ? { icon: CheckCircle2, text: "Active", badge: "badge-green" }
        : { icon: Clock, text: provider?.syncs ? "Awaiting first sync" : "Ready", badge: "badge-neutral" };
  const btn = "btn btn-sm btn-secondary";
  const minutes = Number(item.config.syncMinutes ?? 0);

  return (
    <div className={`card overflow-hidden ${open ? "shadow-[inset_3px_0_0_var(--color-brand)]" : ""}`}>
      <div className="flex flex-wrap items-center gap-3 p-4">
        <button onClick={toggle} className="flex items-center gap-3 min-w-0 flex-1 text-left" data-tip={open ? "Hide activity" : "Show recent activity"} aria-expanded={open}>
          <ProviderMark id={item.provider} label={provider?.label ?? item.name} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 flex-wrap">
              <span className="text-[15px] font-semibold text-fg">{item.name}</span>
              {item.name !== provider?.label && <span className="text-xs text-fg-subtle">{provider?.label}</span>}
              <span className={`badge shrink-0 ${status.badge}`}><status.icon className="w-3 h-3" /> {status.text}</span>
            </span>
            {item.lastStatus === "error" && item.lastError ? <span className="block text-xs text-ink-rose mt-0.5 truncate">{item.lastError}</span> : null}
            <span className="block text-xs text-fg-subtle mt-0.5 truncate">
              {provider?.syncs || item.provider === "webhook_in" ? `${item.contactCount.toLocaleString()} contact${item.contactCount === 1 ? "" : "s"}` : ""}
              {provider?.syncs ? ` · ${minutes > 0 ? `syncs every ${minutes} min` : "manual sync only"}` : ""}
              {item.lastSyncAt ? ` · last synced ${showTime(item.lastSyncAt)}` : ""}
              {item.provider === "webhook_out" ? `Sends to ${String(item.config.url ?? "")}` : ""}
            </span>
          </span>
          <ChevronDown className={`w-4 h-4 text-fg-subtle shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        <div className="flex flex-wrap items-center gap-1.5">
          <button onClick={() => onAct("test")} disabled={busy} className={btn}><CheckCircle2 /> Test</button>
          {provider?.syncs && (
            <button onClick={() => onAct("sync")} disabled={busy || !item.enabled} className={btn}>
              <RefreshCw className={busy ? "animate-spin" : ""} /> Sync now
            </button>
          )}
          {item.provider === "webhook_out" && (
            <button onClick={() => onAct("send_test")} disabled={busy || !item.enabled} className={btn}><Send /> Send test event</button>
          )}
          {item.provider === "webhook_in" && (
            <button onClick={() => onAct("new_hook_url")} disabled={busy} className={btn}><KeyRound /> New URL</button>
          )}
          {provider && provider.fields.length > 0 && (
            <button onClick={onEdit} disabled={busy} className={btn}><Pencil /> Edit</button>
          )}
          <button onClick={() => onAct(item.enabled ? "disable" : "enable")} disabled={busy} className={btn}>
            {item.enabled ? <><Pause /> Pause</> : <><Play /> Resume</>}
          </button>
          <button onClick={() => onAct("delete")} disabled={busy} className={`${btn} btn-icon`} data-tip="Remove"><Trash2 /></button>
        </div>
      </div>

      {open && (
        <div className="border-t border-line bg-surface-2/40 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle mb-2">Recent activity</p>
          {events === null ? (
            <RefreshCw className="w-4 h-4 animate-spin text-fg-subtle" />
          ) : events.length === 0 ? (
            <p className="text-xs text-fg-subtle">No activity recorded yet.</p>
          ) : (
            <ul className="space-y-1">
              {events.map((e) => (
                <li key={e.id} className="text-xs">
                  <span className={e.ok ? "text-ink-green" : "text-ink-rose"}>{e.ok ? "✓" : "✕"}</span>
                  <span className="text-fg-subtle"> {showTime(e.at)} · {e.kind.replace("_", " ")} · </span>
                  <span className="text-fg-muted">{e.summary}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ── Connect / edit form ──────────────────────────────────────────────────

function ConnectForm({
  provider, existing, onClose, onSaved,
}: {
  provider: Provider;
  existing: IntegrationView | null;
  onClose: () => void;
  onSaved: (hookUrl: string | null) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(existing?.name ?? provider.label);
  const [values, setValues] = useState<Record<string, string>>(() => {
    const v: Record<string, string> = {};
    for (const f of provider.fields) {
      v[f.key] = f.secret ? "" : String(existing?.config[f.key] ?? (f.key === "syncMinutes" ? "60" : ""));
    }
    return v;
  });
  const [events, setEvents] = useState<string[]>(
    () => (existing?.config.events as string[] | undefined) ?? OUTGOING_EVENTS.map((e) => e.key),
  );
  const [saving, setSaving] = useState(false);

  async function save() {
    setSaving(true);
    try {
      const res = await fetch(existing ? `/api/integrations/${existing.id}` : "/api/integrations", {
        method: existing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(existing ? { do: "update" } : { provider: provider.id }),
          name,
          values: { ...values, ...(provider.id === "webhook_out" ? { events } : {}) },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Couldn't save that");
      toast.success(existing ? "Saved." : `${provider.label} connected.`);
      onSaved(data.hookUrl ?? null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save that");
    } finally {
      setSaving(false);
    }
  }

  const field = "input";

  return (
    <Overlay onDismiss={onClose} dismissable={!saving} className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3 md:p-6">
      <div className="bg-surface border border-line rounded-xl shadow-lg w-full max-w-lg max-h-[88vh] flex flex-col overflow-hidden">
        <header className="flex items-center justify-between px-5 py-3.5 border-b border-line shrink-0">
          <p className="section-title">{existing ? `Edit ${existing.name}` : `Connect ${provider.label}`}</p>
          <button onClick={onClose} className="btn btn-sm btn-ghost btn-icon"><X /></button>
        </header>
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {provider.howTo && (
            <ol className="text-xs text-fg-muted bg-tint-blue rounded-lg px-4 py-3 space-y-1 list-decimal list-inside">
              {provider.howTo.map((s) => <li key={s}>{s}</li>)}
            </ol>
          )}
          {provider.id === "webhook_in" && (
            <p className="text-xs text-fg-muted bg-tint-blue rounded-lg px-4 py-3">
              You&apos;ll get a private URL once this is saved. Anything that POSTs contacts to it as JSON (one, a list,
              or {"{ \"contacts\": [...] }"}) has them added here. Fields named like name, phone, email and company are
              recognised automatically.
            </p>
          )}

          <div>
            <label className="field-label">Name</label>
            <input className={field} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
          </div>

          {provider.fields.map((f) => (
            <div key={f.key}>
              <label className="field-label">
                {f.label}
                {f.optional && <span className="text-fg-subtle font-normal"> optional</span>}
                {f.secret && existing?.hasSecret && <span className="text-ink-green font-normal"> · saved; leave blank to keep</span>}
              </label>
              {f.multiline ? (
                <textarea
                  className={`${field} font-mono text-xs resize-none`}
                  rows={5}
                  value={values[f.key]}
                  placeholder={f.placeholder}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                />
              ) : (
                <input
                  className={field}
                  type={f.secret ? "password" : "text"}
                  autoComplete="off"
                  value={values[f.key]}
                  placeholder={f.placeholder}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                />
              )}
              {f.help && <p className="field-hint">{f.help}</p>}
            </div>
          ))}

          {provider.id === "webhook_out" && (
            <div>
              <label className="field-label">Send these events</label>
              <div className="space-y-1.5">
                {OUTGOING_EVENTS.map((e) => (
                  <label key={e.key} className="flex items-center gap-2 text-[13px] text-fg cursor-pointer">
                    <input
                      type="checkbox"
                      checked={events.includes(e.key)}
                      onChange={(ev) => setEvents((list) => ev.target.checked ? [...list, e.key] : list.filter((x) => x !== e.key))}
                    />
                    {e.label} <span className="text-[11px] text-fg-subtle font-mono">{e.key}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <p className="text-xs text-fg-subtle">
            Credentials are encrypted on the server and never shown again. This app only reads from {provider.label}; it doesn&apos;t change anything there.
          </p>
        </div>
        <footer className="flex justify-end gap-2 px-5 py-3 border-t border-line shrink-0">
          <button onClick={onClose} className="btn btn-secondary">Cancel</button>
          <button
            onClick={save}
            disabled={saving}
            className="btn btn-primary"
          >
            {saving && <RefreshCw className="animate-spin" />}
            {existing ? "Save" : "Connect"}
          </button>
        </footer>
      </div>
    </Overlay>
  );
}

// ── The incoming webhook's URL, shown once ───────────────────────────────

/** One value to copy, with its own Copy button. */
function CopyField({ label, value }: { label: string; value: string }) {
  const toast = useToast();
  return (
    <div>
      <p className="field-label">{label}</p>
      <div className="flex gap-2">
        <input readOnly value={value} className="input flex-1 min-w-0 font-mono text-xs" onFocus={(e) => e.target.select()} />
        <button onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Copied."))} className="btn btn-primary shrink-0"><Copy /> Copy</button>
      </div>
    </div>
  );
}

/** WhatsApp's webhook: the callback URL and verify token to paste into Meta. */
function WhatsAppHook({ url, onClose }: { url: string; onClose: () => void }) {
  const token = url.split("/").pop() ?? "";
  return (
    <Overlay onDismiss={onClose} className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3 md:p-6">
      <div className="bg-surface border border-line rounded-xl shadow-lg w-full max-w-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <p className="section-title">Point WhatsApp here</p>
          <button onClick={onClose} className="btn btn-sm btn-ghost btn-icon"><X /></button>
        </div>
        <p className="text-xs text-ink-rose bg-tint-rose rounded-lg px-3 py-2">
          Copy both now. They&apos;re only shown this once; if they&apos;re lost, remove WhatsApp here and connect it again.
        </p>
        <CopyField label="Callback URL" value={url} />
        <CopyField label="Verify token" value={token} />
        <ol className="text-[13px] text-fg-muted list-decimal pl-5 space-y-1">
          <li>In Meta&apos;s developer dashboard, open WhatsApp → Configuration → Webhook → Edit.</li>
          <li>Paste the callback URL and verify token, then Verify and save.</li>
          <li>Under Webhook fields, subscribe to <span className="font-medium text-fg">messages</span>.</li>
          <li>Back here, press Test on the WhatsApp connection.</li>
        </ol>
      </div>
    </Overlay>
  );
}

function HookUrl({ url, onClose }: { url: string; onClose: () => void }) {
  const toast = useToast();
  if (url.includes("/api/whatsapp/hook/")) return <WhatsAppHook url={url} onClose={onClose} />;
  const example = `curl -X POST '${url}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"name":"Jane Example","phone":"555-555-0100","email":"jane@example.com"}'`;
  return (
    <Overlay onDismiss={onClose} className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3 md:p-6">
      <div className="bg-surface border border-line rounded-xl shadow-lg w-full max-w-lg p-5 space-y-4">
        <div className="flex items-center justify-between">
          <p className="section-title">Your webhook URL</p>
          <button onClick={onClose} className="btn btn-sm btn-ghost btn-icon"><X /></button>
        </div>
        <p className="text-xs text-ink-rose bg-tint-rose rounded-lg px-3 py-2">
          Copy it now. It&apos;s only shown this once; if it&apos;s lost, make a new one. Anyone with it can add contacts, so keep it private.
        </p>
        <div className="flex gap-2">
          <input readOnly value={url} className="input flex-1 min-w-0 font-mono text-xs" onFocus={(e) => e.target.select()} />
          <button
            onClick={() => navigator.clipboard.writeText(url).then(() => toast.success("Copied."))}
            className="btn btn-primary shrink-0"
          >
            <Copy /> Copy
          </button>
        </div>
        <div>
          <p className="field-label">Try it</p>
          <pre className="text-[11px] font-mono bg-surface-2 border border-line rounded-lg p-3 overflow-x-auto whitespace-pre">{example}</pre>
        </div>
      </div>
    </Overlay>
  );
}
