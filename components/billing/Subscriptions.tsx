"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Search, Repeat, Users, CreditCard, Mail, Check, Minus, CalendarClock, Sparkles, Ban } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import StatCard from "@/components/ui/StatCard";
import { money } from "@/components/billing/InvoiceDocument";
import { ADDONS, PLANS, catalogItem, units } from "@/lib/billing-catalog";
import { useToast } from "@/lib/toast";
import { getErrorMessage } from "@/lib/utils";

/** Staff: each client's monthly plan, and the catalog's prices. */

export interface SubLine { key: string; name: string; quantity: number; unitAmount: number }
export interface Subscription {
  id: string;
  accountId: string;
  status: string;
  plan: string;
  users: number;
  lines: SubLine[];
  monthly: number;
  nextBillAt: number | null;
  autopay: boolean;
  daysUntilDue: number | null;
  cancelAt: number | null;
  hasPaymentMethod: boolean;
}
interface Client { id: string; name: string; billingEmail: string; billed: boolean }
type Prices = Record<string, number | null>;

const day = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", ...init });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j as T;
}

export function usePrices(): { prices: Prices | null; error: string; reload: () => void; setPrices: (p: Prices) => void } {
  const [prices, setPrices] = useState<Prices | null>(null);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    call<{ prices: Array<{ key: string; unitAmount: number | null }> }>("/api/billing/catalog")
      .then((j) => { if (alive) { setPrices(Object.fromEntries(j.prices.map((p) => [p.key, p.unitAmount]))); setError(""); } })
      .catch((e) => alive && setError(getErrorMessage(e, "Couldn't load the catalog.")));
    return () => { alive = false; };
  }, [nonce]);
  return { prices, error, reload: () => setNonce((n) => n + 1), setPrices };
}

export function StatusPill({ s }: { s: Subscription }) {
  if (s.cancelAt) return <span className="badge badge-amber">Ends {day(s.cancelAt)}</span>;
  if (s.status === "past_due" || s.status === "unpaid") return <span className="badge badge-rose">Payment overdue</span>;
  if (s.status === "incomplete") return <span className="badge badge-amber">Waiting on payment</span>;
  return <span className="badge badge-green">Active</span>;
}

// ── The list ─────────────────────────────────────────────────────────────

export function SubscriptionsTab({ clients, onChanged }: { clients: Client[]; onChanged: () => void }) {
  const [subs, setSubs] = useState<Subscription[] | null>(null);
  const [error, setError] = useState("");
  const [nonce, setNonce] = useState(0);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string | null | "new">(null);
  const { prices, error: priceError, reload: reloadPrices } = usePrices();

  useEffect(() => {
    let alive = true;
    call<{ subscriptions: Subscription[] }>("/api/billing/subscriptions")
      .then((j) => { if (alive) { setSubs(j.subscriptions); setError(""); } })
      .catch((e) => alive && setError(getErrorMessage(e, "Couldn't load subscriptions.")));
    return () => { alive = false; };
  }, [nonce]);
  const reload = () => { setNonce((n) => n + 1); onChanged(); };

  const name = (id: string) => clients.find((c) => c.id === id)?.name ?? "Unknown client";
  const shown = useMemo(() => (subs ?? []).filter((s) => !q.trim() || name(s.accountId).toLowerCase().includes(q.trim().toLowerCase())), [subs, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const mrr = (subs ?? []).filter((s) => !s.cancelAt).reduce((n, s) => n + s.monthly, 0);
  const seats = (subs ?? []).reduce((n, s) => n + s.users, 0);
  const autopay = (subs ?? []).filter((s) => s.autopay).length;
  const trouble = (subs ?? []).filter((s) => s.status === "past_due" || s.status === "unpaid").length;

  return (
    <div className="space-y-5">
      {(error || priceError) && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error || priceError}</p>}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label="Monthly recurring" value={money(mrr)} hint={`${subs?.length ?? 0} subscription${subs?.length === 1 ? "" : "s"}`} icon={Repeat} tone="bg-tint-violet text-ink-violet" loading={!subs && !error} />
        <StatCard label="Users billed" value={seats} icon={Users} tone="bg-tint-blue text-ink-blue" loading={!subs && !error} />
        <StatCard label="On autopay" value={autopay} hint={subs?.length ? `of ${subs.length}` : undefined} icon={CreditCard} tone="bg-tint-green text-ink-green" loading={!subs && !error} />
        <StatCard label="Payment overdue" value={trouble} icon={CalendarClock} tone={trouble ? "bg-tint-rose text-ink-rose" : "bg-tint-slate text-ink-slate"} loading={!subs && !error} />
      </div>

      <section className="card overflow-hidden">
        <div className="px-4 py-3 border-b border-line flex items-center gap-2 flex-wrap">
          <label className="relative w-full sm:w-64">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
            <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a client" />
          </label>
          <button className="btn btn-primary ml-auto" onClick={() => setEditing("new")} disabled={!prices}><Plus />Set up a plan</button>
          <button onClick={() => { reload(); reloadPrices(); }} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
        </div>
        <div className="hidden md:grid grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_7rem_7.5rem_8rem_7.5rem] gap-3 px-4 py-2 border-b border-line text-[11px] font-medium uppercase tracking-wide text-fg-subtle">
          <span>Client</span><span>Plan</span><span>Billing</span><span>Next bill</span><span className="text-right">Monthly</span><span>Status</span>
        </div>
        {!subs && !error && <p className="px-4 py-12 text-center text-sm text-fg-subtle">Loading…</p>}
        {subs && shown.length === 0 && (
          <div className="px-4 py-14 text-center">
            <Repeat className="w-8 h-8 mx-auto text-fg-subtle" />
            <p className="mt-2 text-sm text-fg-muted">{subs.length ? "No client matches." : "No subscriptions yet. Set up a client's plan and Stripe bills them every month."}</p>
          </div>
        )}
        <ul className="divide-y divide-line">
          {shown.map((s) => {
            const plan = catalogItem(s.plan);
            const extras = s.lines.filter((l) => catalogItem(l.key)?.kind === "addon");
            return (
              <li key={s.id}>
                <button type="button" onClick={() => setEditing(s.accountId)} className="w-full text-left grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.2fr)_7rem_7.5rem_8rem_7.5rem] items-center gap-x-3 gap-y-0.5 px-4 py-3 hover:bg-surface-2/60 transition-colors">
                  <span className="text-sm font-medium text-fg truncate">{name(s.accountId)}</span>
                  <span className="md:hidden text-sm font-semibold tabular-nums text-right">{money(s.monthly)}</span>
                  <span className="min-w-0">
                    <span className="block text-sm text-fg truncate">{plan?.name ?? "Custom"} · {units(s.users, "user")}</span>
                    {extras.length > 0 && <span className="block text-xs text-fg-subtle truncate">+ {extras.map((e) => `${e.quantity} × ${e.name}`).join(", ")}</span>}
                  </span>
                  <span className="hidden md:inline-flex items-center gap-1.5 text-[13px] text-fg-muted">{s.autopay ? <><CreditCard className="w-3.5 h-3.5" />Autopay</> : <><Mail className="w-3.5 h-3.5" />Emailed</>}</span>
                  <span className="hidden md:block text-[13px] text-fg-muted">{s.cancelAt ? "—" : day(s.nextBillAt)}</span>
                  <span className="hidden md:block text-sm font-semibold tabular-nums text-right">{money(s.monthly)}<span className="text-xs font-normal text-fg-subtle"> /mo</span></span>
                  <span className="hidden md:block"><StatusPill s={s} /></span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {editing && prices && (
        <SubscriptionEditor
          clients={clients}
          prices={prices}
          accountId={editing === "new" ? "" : editing}
          existing={editing === "new" ? null : (subs ?? []).find((s) => s.accountId === editing) ?? null}
          onClose={() => setEditing(null)}
          onSaved={() => { setEditing(null); reload(); }}
        />
      )}
    </div>
  );
}

// ── Setting up or changing one client's plan ─────────────────────────────

function SubscriptionEditor({ clients, prices, accountId: initialAccount, existing, onClose, onSaved }: {
  clients: Client[];
  prices: Prices;
  accountId: string;
  existing: Subscription | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const toast = useToast();
  const [accountId, setAccountId] = useState(initialAccount);
  const [email, setEmail] = useState(clients.find((c) => c.id === initialAccount)?.billingEmail ?? "");
  const [plan, setPlan] = useState(existing?.plan || "pro");
  const [users, setUsers] = useState(String(existing?.users || 1));
  const [customPrice, setCustomPrice] = useState(() => {
    const line = existing?.lines.find((l) => l.key === "enterprise");
    return line ? (line.unitAmount / 100).toFixed(2) : "";
  });
  const [addons, setAddons] = useState<Record<string, number>>(() => Object.fromEntries((existing?.lines ?? []).filter((l) => catalogItem(l.key)?.kind === "addon").map((l) => [l.key, l.quantity])));
  const [autopay, setAutopay] = useState(existing?.autopay ?? false);
  const [days, setDays] = useState(existing?.daysUntilDue ?? 15);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"save" | "cancel" | null>(null);
  const [err, setErr] = useState("");

  const client = clients.find((c) => c.id === accountId);
  const seatCount = Math.max(0, Math.round(Number(users) || 0));
  const planPrice = plan === "enterprise" ? Math.round(Number(customPrice) * 100) || 0 : prices[plan] ?? 0;
  const lines = [
    { name: `${catalogItem(plan)?.name ?? ""} plan`, quantity: seatCount, unit: "user", unitAmount: planPrice },
    ...Object.entries(addons).filter(([, q]) => q > 0).map(([k, q]) => ({ name: catalogItem(k)?.name ?? k, quantity: q, unit: catalogItem(k)?.unit ?? "", unitAmount: prices[k] ?? 0 })),
  ];
  const monthly = lines.reduce((n, l) => n + l.quantity * l.unitAmount, 0);
  const validEmail = Boolean(client?.billed) || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const ready = Boolean(accountId) && seatCount > 0 && planPrice > 0 && validEmail && !busy;

  const pickClient = async (id: string) => {
    setAccountId(id);
    const c = clients.find((x) => x.id === id);
    setEmail(c?.billingEmail ?? "");
    if (id && !c?.billingEmail) {
      try {
        const j = await call<{ email: string }>(`/api/billing?suggest=${encodeURIComponent(id)}`);
        setEmail((cur) => cur || j.email || "");
      } catch { /* type it */ }
    }
  };
  const bump = (key: string, d: number) => setAddons((a) => ({ ...a, [key]: Math.max(0, (a[key] ?? 0) + d) }));

  async function save() {
    setBusy(true); setErr("");
    try {
      await call(`/api/billing/subscriptions/${accountId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() || undefined, plan, users: seatCount, customPlanPrice: plan === "enterprise" ? planPrice : undefined, addons, autopay, daysUntilDue: days }),
      });
      toast.success(existing ? "Plan updated. The difference is prorated on the next invoice." : `${client?.name ?? "The client"} is set up; Stripe bills them monthly.`);
      onSaved();
    } catch (e) {
      setErr(getErrorMessage(e, "Couldn't save the plan."));
      setAsking(null);
    } finally {
      setBusy(false);
    }
  }
  async function cancel() {
    setBusy(true);
    try {
      await call(`/api/billing/subscriptions/${accountId}`, { method: "DELETE" });
      toast.success("Billing stops at the end of the paid month.");
      onSaved();
    } catch (e) {
      setErr(getErrorMessage(e, "Couldn't cancel."));
      setAsking(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open
      onClose={busy ? () => {} : onClose}
      width="xl"
      title={existing ? `${client?.name ?? "Client"}'s plan` : "Set up a plan"}
      subtitle="Billed every month by Stripe; changes are prorated"
      footer={<>
        {err && <p className="mr-auto text-[13px] text-ink-rose">{err}</p>}
        {!err && existing && !existing.cancelAt && <button className="btn btn-danger-ghost mr-auto" onClick={() => setAsking("cancel")} disabled={busy}><Ban />Stop billing</button>}
        {!err && (!existing || existing.cancelAt) && <span className="mr-auto" />}
        <button className="btn btn-secondary" onClick={onClose} disabled={busy}>Close</button>
        <button className="btn btn-primary" onClick={() => setAsking("save")} disabled={!ready}>{busy && asking === "save" ? <RefreshCw className="animate-spin" /> : <Check />}{existing ? "Save changes" : "Start billing"}</button>
      </>}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] items-start">
        <div className="space-y-6 min-w-0">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="field-label">Client</span>
              <Select value={accountId} onChange={pickClient} searchable disabled={Boolean(existing)} placeholder="Choose a client" options={clients.map((c) => ({ value: c.id, label: c.name }))} />
            </div>
            <label className="block">
              <span className="field-label">Billing email</span>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="billing@client.com" />
            </label>
          </div>

          <div>
            <span className="field-label">Plan</span>
            <div className="grid gap-3 sm:grid-cols-2">
              {PLANS.map((p) => {
                const on = plan === p.key;
                return (
                  <button key={p.key} type="button" onClick={() => setPlan(p.key)}
                    className={`text-left rounded-xl border p-4 transition-colors ${on ? "border-brand bg-tint-blue/40 ring-2 ring-brand/20" : "border-line hover:bg-surface-2"}`}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-fg">{p.name}</span>
                      {p.key === "pro" && <span className="badge badge-blue">Most popular</span>}
                      {on && p.key !== "pro" && <Check className="w-4 h-4 text-brand" />}
                    </span>
                    <span className="block mt-1 text-[13px] text-fg-muted">
                      {p.custom ? "Custom pricing" : <><span className="text-lg font-bold text-fg tabular-nums">{money(prices[p.key] ?? p.listPrice ?? 0)}</span> per user / month</>}
                    </span>
                    <span className="block mt-2 text-[12px] text-fg-subtle">{p.blurb}</span>
                  </button>
                );
              })}
            </div>
            {plan === "enterprise" && (
              <label className="block mt-3 max-w-56">
                <span className="field-label">Enterprise price per user / month</span>
                <span className="relative block">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-fg-subtle pointer-events-none">$</span>
                  <input className="input pl-6 tabular-nums" inputMode="decimal" value={customPrice} onChange={(e) => setCustomPrice(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="0.00" />
                </span>
              </label>
            )}
          </div>

          <label className="block max-w-56">
            <span className="field-label">Users</span>
            <input className="input tabular-nums" inputMode="numeric" value={users} onChange={(e) => setUsers(e.target.value.replace(/[^0-9]/g, ""))} />
          </label>

          <div>
            <span className="field-label">Add-ons</span>
            <ul className="rounded-xl border border-line divide-y divide-line">
              {ADDONS.map((a) => {
                const price = prices[a.key];
                const qty = addons[a.key] ?? 0;
                return (
                  <li key={a.key} className="flex items-center gap-3 px-3 py-2.5">
                    <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${a.key.startsWith("ai_") || a.key === "custom_ai" ? "bg-tint-violet text-ink-violet" : "bg-surface-2 text-fg-muted"}`}>{a.key.startsWith("ai_") || a.key === "custom_ai" ? <Sparkles className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm text-fg">{a.name}</span>
                      <span className="block text-xs text-fg-subtle">{price ? `${money(price)} per ${a.unit} / month` : "No price set yet (Catalog tab)"}</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Fewer ${a.name}`} disabled={!qty} onClick={() => bump(a.key, -1)}><Minus /></button>
                      <span className="w-7 text-center text-sm tabular-nums">{qty}</span>
                      <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`More ${a.name}`} disabled={!price} onClick={() => bump(a.key, 1)}><Plus /></button>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>

          <div>
            <span className="field-label">How they pay</span>
            <div className="grid gap-3 sm:grid-cols-2">
              <button type="button" onClick={() => setAutopay(false)} className={`text-left rounded-xl border p-3.5 ${!autopay ? "border-brand ring-2 ring-brand/20" : "border-line hover:bg-surface-2"}`}>
                <span className="flex items-center gap-2 text-sm font-medium text-fg"><Mail className="w-4 h-4" />Email the invoice</span>
                <span className="block text-[12px] text-fg-subtle mt-1">Stripe emails each month&apos;s invoice to pay online.</span>
              </button>
              <button type="button" onClick={() => setAutopay(true)} className={`text-left rounded-xl border p-3.5 ${autopay ? "border-brand ring-2 ring-brand/20" : "border-line hover:bg-surface-2"}`}>
                <span className="flex items-center gap-2 text-sm font-medium text-fg"><CreditCard className="w-4 h-4" />Autopay</span>
                <span className="block text-[12px] text-fg-subtle mt-1">Charged monthly to the card or bank the client saved.{existing && !existing.hasPaymentMethod ? " They haven't saved one yet." : ""}</span>
              </button>
            </div>
            {!autopay && (
              <span className="segmented mt-3">
                {[0, 7, 15, 30].map((d) => (
                  <button key={d} type="button" className="segmented-item" aria-pressed={days === d} onClick={() => setDays(d)}>{d === 0 ? "Due on receipt" : `Net ${d}`}</button>
                ))}
              </span>
            )}
          </div>
        </div>

        {/* Monthly summary */}
        <aside className="lg:sticky lg:top-0 rounded-xl border border-line bg-surface-2/50 p-4 space-y-3">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">Every month</p>
          <ul className="space-y-2 text-[13px]">
            {lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-3">
                <span className="min-w-0"><span className="block text-fg truncate">{l.name}</span><span className="block text-xs text-fg-subtle">{units(l.quantity, l.unit)} × {money(l.unitAmount)}</span></span>
                <span className="tabular-nums text-fg">{money(l.quantity * l.unitAmount)}</span>
              </li>
            ))}
          </ul>
          <div className="flex justify-between items-baseline border-t border-line pt-3">
            <span className="text-sm font-semibold text-fg">Total</span>
            <span className="text-xl font-bold tabular-nums text-fg">{money(monthly)}<span className="text-xs font-normal text-fg-subtle"> /mo</span></span>
          </div>
          <p className="text-[11px] text-fg-subtle">Before taxes and fees. {existing ? `Next bill ${day(existing.nextBillAt)}; changes are prorated onto it.` : "The first invoice goes out when billing starts."}</p>
        </aside>
      </div>

      <ConfirmDialog
        open={asking === "save"}
        variant="warning"
        title={existing ? `Change ${client?.name ?? "this client"}'s plan?` : `Start billing ${client?.name ?? "this client"} ${money(monthly)} a month?`}
        description={existing
          ? `From now on they're billed ${money(monthly)} a month${autopay ? ", charged automatically" : ", by emailed invoice"}. The difference for the rest of this month is prorated onto the next invoice.`
          : `Stripe ${autopay ? "charges their saved payment method" : `emails the first invoice to ${email.trim() || client?.billingEmail}`} now, then again every month.`}
        confirmLabel={existing ? "Save changes" : "Start billing"}
        loading={busy}
        onConfirm={save}
        onCancel={() => setAsking(null)}
      />
      <ConfirmDialog
        open={asking === "cancel"}
        title={`Stop billing ${client?.name ?? "this client"}?`}
        description="Their subscription ends at the end of the month they've paid for; nothing more is charged after that. You can set up a plan again any time."
        confirmLabel="Stop billing"
        loading={busy}
        onConfirm={cancel}
        onCancel={() => setAsking(null)}
      />
    </Drawer>
  );
}

// ── The catalog: prices ──────────────────────────────────────────────────

export function CatalogTab() {
  const toast = useToast();
  const { prices, error, setPrices } = usePrices();
  const [editing, setEditing] = useState<string | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(key: string) {
    const cents = Math.round(Number(value) * 100);
    if (!(cents > 0)) { toast.error("Enter a price."); return; }
    setBusy(true);
    try {
      const j = await call<{ prices: Array<{ key: string; unitAmount: number | null }> }>("/api/billing/catalog", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, unitAmount: cents }),
      });
      setPrices(Object.fromEntries(j.prices.map((p) => [p.key, p.unitAmount])));
      setEditing(null);
      toast.success("Price saved. Clients already on it keep their old price until their plan is next saved.");
    } catch (e) {
      toast.error(getErrorMessage(e, "Couldn't save the price."));
    } finally {
      setBusy(false);
    }
  }

  const row = (key: string, name: string, unit: string, blurb: string, custom?: boolean) => {
    const price = prices?.[key];
    return (
      <li key={key} className="flex items-center gap-3 px-4 py-3 flex-wrap">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-fg">{name}</span>
          <span className="block text-xs text-fg-subtle">{blurb}</span>
        </span>
        {custom ? <span className="text-[13px] text-fg-muted">Priced per client</span> : editing === key ? (
          <span className="flex items-center gap-2">
            <span className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-[13px] text-fg-subtle pointer-events-none">$</span>
              <input autoFocus className="input pl-6 w-28 tabular-nums" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value.replace(/[^0-9.]/g, ""))}
                onKeyDown={(e) => { if (e.key === "Enter") save(key); if (e.key === "Escape") setEditing(null); }} />
            </span>
            <span className="text-xs text-fg-subtle">per {unit} / mo</span>
            <button className="btn btn-primary btn-sm" onClick={() => save(key)} disabled={busy}>{busy ? <RefreshCw className="animate-spin" /> : "Save"}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
          </span>
        ) : (
          <span className="flex items-center gap-3">
            <span className={`text-sm tabular-nums ${price ? "font-semibold text-fg" : "text-fg-subtle italic"}`}>{price ? `${money(price)} / ${unit} / mo` : "No price yet"}</span>
            <button className="btn btn-secondary btn-sm" onClick={() => { setEditing(key); setValue(price ? (price / 100).toFixed(2) : ""); }} disabled={!prices}>{price ? "Change" : "Set price"}</button>
          </span>
        )}
      </li>
    );
  };

  return (
    <div className="space-y-5">
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      <section className="card overflow-hidden">
        <div className="px-4 py-3 border-b border-line"><h2 className="section-title">Plans</h2><p className="text-xs text-fg-subtle">Per user per month, as on atlantisutility.com/pricing.</p></div>
        <ul className="divide-y divide-line">{PLANS.map((p) => row(p.key, p.name, p.unit, p.blurb, p.custom))}</ul>
      </section>
      <section className="card overflow-hidden">
        <div className="px-4 py-3 border-b border-line"><h2 className="section-title">Add-ons</h2><p className="text-xs text-fg-subtle">Available on every plan. Set a price before adding one to a client.</p></div>
        <ul className="divide-y divide-line">{ADDONS.map((a) => row(a.key, a.name, a.unit, a.blurb))}</ul>
      </section>
    </div>
  );
}
