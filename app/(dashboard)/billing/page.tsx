"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Plus, RefreshCw, Search, Receipt, Send, CheckCircle2, AlertTriangle, FileText, FileDown, ExternalLink,
  Ban, CreditCard, Clock3, Trash2, Copy, Wallet,
} from "lucide-react";
import Header from "@/components/layout/Header";
import StatCard from "@/components/ui/StatCard";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import InvoiceDocument, { money, type DocLine } from "@/components/billing/InvoiceDocument";
import { SubscriptionsTab, CatalogTab, StatusPill, usePrices, type Subscription } from "@/components/billing/Subscriptions";
import { CATALOG, catalogItem, units } from "@/lib/billing-catalog";
import { useToast } from "@/lib/toast";
import { usePolling } from "@/lib/use-polling";
import { getErrorMessage } from "@/lib/utils";

/**
 * Billing through Stripe. Atlantis staff see and invoice every client;
 * a client sees and pays their own invoices, and manages how they pay in
 * Stripe's portal. lib/stripe.ts holds the rules.
 */

interface Invoice {
  id: string;
  number: string;
  accountId: string;
  accountName: string;
  customerEmail: string;
  status: string;
  currency: string;
  total: number;
  amountDue: number;
  amountPaid: number;
  amountRemaining: number;
  createdAt: number;
  dueAt: number | null;
  paidAt: number | null;
  sentAt: number | null;
  memo: string;
  footer: string;
  lines: Array<{ description: string; quantity: number; unitAmount: number; amount: number }>;
  hostedUrl: string | null;
  pdfUrl: string | null;
}
interface Client { id: string; name: string; billingEmail: string; billed: boolean }
interface Loaded {
  configured: boolean;
  testMode?: boolean;
  staff: boolean;
  invoices: Invoice[];
  accounts?: Client[];
  billed?: boolean;
  billingEmail?: string;
  subscription?: Subscription | null;
}

const STATUS: Record<string, { label: string; badge: string }> = {
  draft: { label: "Draft", badge: "badge-neutral" },
  open: { label: "Unpaid", badge: "badge-blue" },
  overdue: { label: "Overdue", badge: "badge-rose" },
  paid: { label: "Paid", badge: "badge-green" },
  void: { label: "Void", badge: "badge-neutral" },
  uncollectible: { label: "Uncollectible", badge: "badge-amber" },
};
const day = (ms: number | null) => (ms ? new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—");
const DAY = 86_400_000;

function StatusBadge({ s }: { s: string }) {
  const st = STATUS[s] ?? { label: s, badge: "badge-neutral" };
  return <span className={`badge ${st.badge}`}>{st.label}</span>;
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", ...init });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`);
  return j as T;
}

export default function BillingPage() {
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    call<Loaded>("/api/billing")
      .then((d) => { if (alive) { setData(d); setError(null); } })
      .catch((e) => alive && setError(getErrorMessage(e, "Couldn't load billing.")));
    return () => { alive = false; };
  }, [nonce]);
  const reload = () => setNonce((n) => n + 1);
  usePolling(reload, 60_000);

  if (error && !data) {
    return (
      <div>
        <Header title="Billing" subtitle="Invoices and payments" />
        <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>
      </div>
    );
  }
  if (!data) {
    return (
      <div>
        <Header title="Billing" subtitle="Invoices and payments" />
        <p className="py-16 text-center text-sm text-fg-subtle">Loading…</p>
      </div>
    );
  }
  if (!data.configured) {
    return (
      <div>
        <Header title="Billing" subtitle="Invoices and payments" />
        <div className="card p-6 flex items-start gap-3">
          <span className="w-9 h-9 rounded-lg bg-tint-violet text-ink-violet flex items-center justify-center shrink-0"><Receipt className="w-4.5 h-4.5" /></span>
          <div>
            <p className="text-sm font-medium text-fg">Billing isn&apos;t switched on yet</p>
            <p className="text-[13px] text-fg-muted mt-0.5">{data.staff ? "Add the Stripe secret key (STRIPE_SECRET_KEY) to turn it on." : "Atlantis will turn on online invoices and payments here soon."}</p>
          </div>
        </div>
      </div>
    );
  }
  return data.staff ? <StaffBilling data={data} reload={reload} /> : <ClientBilling data={data} />;
}

function TestBanner({ on }: { on?: boolean }) {
  if (!on) return null;
  return <p className="text-[13px] rounded-lg px-4 py-2.5 bg-tint-amber text-ink-amber mb-5">Stripe test mode: invoices and payments here are for testing, and nothing real is charged.</p>;
}

// ── Atlantis staff: every client ─────────────────────────────────────────

function StaffBilling({ data, reload }: { data: Loaded; reload: () => void }) {
  const [filter, setFilter] = useState<"all" | "draft" | "open" | "overdue" | "paid" | "void">("all");
  const [client, setClient] = useState("");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);
  const [tab, setTab] = useState<"invoices" | "subscriptions" | "catalog">("invoices");
  const [now] = useState(() => Date.now());

  const all = data.invoices;
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return all.filter((i) => {
      if (filter === "open" && !(i.status === "open" || i.status === "overdue")) return false;
      if (filter !== "all" && filter !== "open" && i.status !== filter) return false;
      if (client && i.accountId !== client) return false;
      return !needle || `${i.number} ${i.accountName} ${i.customerEmail} ${i.memo}`.toLowerCase().includes(needle);
    });
  }, [all, filter, client, q]);

  const unpaid = all.filter((i) => i.status === "open" || i.status === "overdue");
  const overdue = all.filter((i) => i.status === "overdue");
  const paid30 = all.filter((i) => i.status === "paid" && (i.paidAt ?? 0) > now - 30 * DAY);
  const drafts = all.filter((i) => i.status === "draft");
  const open = all.find((i) => i.id === openId) ?? null;

  return (
    <div>
      <Header
        title="Billing"
        subtitle="Plans, invoices and payments for every client, through Stripe"
        actions={tab === "invoices" && <button className="btn btn-primary" onClick={() => setBuilding(true)}><Plus />New invoice</button>}
      />
      <TestBanner on={data.testMode} />
      <span className="segmented mb-5">
        {([["invoices", "Invoices"], ["subscriptions", "Subscriptions"], ["catalog", "Catalog"]] as const).map(([k, l]) => (
          <button key={k} type="button" className="segmented-item" aria-pressed={tab === k} onClick={() => setTab(k)}>{l}</button>
        ))}
      </span>
      {tab === "subscriptions" && <SubscriptionsTab clients={data.accounts ?? []} onChanged={reload} />}
      {tab === "catalog" && <CatalogTab />}
      {tab === "invoices" && <>

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4 mb-5">
        <StatCard label="Outstanding" value={money(unpaid.reduce((n, i) => n + i.amountRemaining, 0))} hint={`${unpaid.length} unpaid`} icon={Wallet} tone="bg-tint-blue text-ink-blue" onClick={() => setFilter("open")} active={filter === "open"} />
        <StatCard label="Overdue" value={money(overdue.reduce((n, i) => n + i.amountRemaining, 0))} hint={`${overdue.length} invoice${overdue.length === 1 ? "" : "s"}`} icon={AlertTriangle} tone={overdue.length ? "bg-tint-rose text-ink-rose" : "bg-tint-slate text-ink-slate"} onClick={() => setFilter("overdue")} active={filter === "overdue"} />
        <StatCard label="Paid, last 30 days" value={money(paid30.reduce((n, i) => n + i.amountPaid, 0))} hint={`${paid30.length} payment${paid30.length === 1 ? "" : "s"}`} icon={CheckCircle2} tone="bg-tint-green text-ink-green" onClick={() => setFilter("paid")} active={filter === "paid"} />
        <StatCard label="Drafts" value={drafts.length} hint="Not sent yet" icon={FileText} tone="bg-tint-slate text-ink-slate" onClick={() => setFilter("draft")} active={filter === "draft"} />
      </div>

      <section className="card overflow-hidden">
        <div className="px-4 py-3 border-b border-line flex items-center gap-2 flex-wrap">
          <span className="segmented max-w-full overflow-x-auto">
            {([["all", "All"], ["draft", "Drafts"], ["open", "Unpaid"], ["overdue", "Overdue"], ["paid", "Paid"], ["void", "Void"]] as const).map(([k, l]) => (
              <button key={k} type="button" className="segmented-item" aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>
            ))}
          </span>
          <div className="w-full sm:w-56">
            <Select value={client} onChange={setClient} searchable clearable placeholder="Every client"
              options={(data.accounts ?? []).map((a) => ({ value: a.id, label: a.name }))} />
          </div>
          <label className="relative ml-auto w-full sm:w-60">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
            <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number, client or email" />
          </label>
          <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
        </div>

        <div className="hidden md:grid grid-cols-[8rem_minmax(0,1.4fr)_7rem_7rem_7.5rem_6.5rem] gap-3 px-4 py-2 border-b border-line text-[11px] font-medium uppercase tracking-wide text-fg-subtle">
          <span>Invoice</span><span>Client</span><span>Issued</span><span>Due</span><span className="text-right">Amount</span><span>Status</span>
        </div>
        {shown.length === 0 && (
          <div className="px-4 py-14 text-center">
            <Receipt className="w-8 h-8 mx-auto text-fg-subtle" />
            <p className="mt-2 text-sm text-fg-muted">{all.length ? "No invoices match." : "No invoices yet. Create the first one with New invoice."}</p>
          </div>
        )}
        <ul className="divide-y divide-line">
          {shown.map((i) => (
            <li key={i.id}>
              <button type="button" onClick={() => setOpenId(i.id)} className="w-full text-left grid grid-cols-[minmax(0,1fr)_auto] md:grid-cols-[8rem_minmax(0,1.4fr)_7rem_7rem_7.5rem_6.5rem] items-center gap-x-3 gap-y-0.5 px-4 py-3 hover:bg-surface-2/60 transition-colors">
                <span className="text-sm font-medium text-fg tabular-nums truncate">{i.number}</span>
                <span className="md:hidden text-sm font-semibold tabular-nums text-right">{money(i.total, i.currency)}</span>
                <span className="min-w-0">
                  <span className="block text-sm text-fg truncate">{i.accountName}</span>
                  <span className="block text-xs text-fg-subtle truncate">{i.customerEmail}</span>
                </span>
                <span className="md:hidden justify-self-end"><StatusBadge s={i.status} /></span>
                <span className="hidden md:block text-[13px] text-fg-muted">{day(i.sentAt ?? i.createdAt)}</span>
                <span className={`hidden md:block text-[13px] ${i.status === "overdue" ? "text-ink-rose font-medium" : "text-fg-muted"}`}>{day(i.dueAt)}</span>
                <span className="hidden md:block text-sm font-semibold tabular-nums text-right">{money(i.total, i.currency)}</span>
                <span className="hidden md:block"><StatusBadge s={i.status} /></span>
              </button>
            </li>
          ))}
        </ul>
        {all.length > 0 && <p className="px-4 py-2.5 border-t border-line text-xs text-fg-subtle">Showing {shown.length} of {all.length} invoices.</p>}
      </section>
      </>}

      {open && <InvoiceDrawer invoice={open} staff onClose={() => setOpenId(null)} onChanged={reload} />}
      {building && <InvoiceBuilder clients={data.accounts ?? []} onClose={() => setBuilding(false)} onDone={(id) => { setBuilding(false); reload(); if (id) setOpenId(id); }} />}
    </div>
  );
}

// ── The invoice builder ──────────────────────────────────────────────────

const TERMS = [
  { days: 0, label: "Due on receipt" },
  { days: 7, label: "Net 7" },
  { days: 15, label: "Net 15" },
  { days: 30, label: "Net 30" },
  { days: 60, label: "Net 60" },
];

interface DraftLine { description: string; quantity: string; price: string }
const blankLine = (): DraftLine => ({ description: "", quantity: "1", price: "" });
const cents = (price: string) => Math.round(Number(price.replace(/[^0-9.]/g, "")) * 100) || 0;

function InvoiceBuilder({ clients, onClose, onDone }: { clients: Client[]; onClose: () => void; onDone: (id: string | null) => void }) {
  const toast = useToast();
  const [accountId, setAccountId] = useState("");
  const [email, setEmail] = useState("");
  const [days, setDays] = useState(30);
  const [lines, setLines] = useState<DraftLine[]>([blankLine()]);
  const [memo, setMemo] = useState("");
  const [footer, setFooter] = useState("Thank you for your business. Questions about this invoice? Reply to this email or call us.");
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);
  const [confirmSend, setConfirmSend] = useState(false);
  const [err, setErr] = useState("");
  const [now] = useState(() => Date.now());
  const { prices } = usePrices();

  const client = clients.find((c) => c.id === accountId);
  const quickAdd = (key: string) => {
    const item = catalogItem(key);
    const price = prices?.[key];
    if (!item || !price) return;
    const line = { description: item.kind === "plan" ? `${item.name} plan, per user` : item.name, quantity: "1", price: (price / 100).toFixed(2) };
    setLines((ls) => (ls.length === 1 && !ls[0].description && !ls[0].price ? [line] : [...ls, line]));
  };
  const docLines: DocLine[] = lines.map((l) => ({ description: l.description, quantity: Number(l.quantity) || 0, unitAmount: cents(l.price) }));
  const total = docLines.reduce((n, l) => n + Math.round(l.quantity * l.unitAmount), 0);
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const ready = Boolean(accountId) && validEmail && lines.length > 0 && lines.every((l) => l.description.trim() && Number(l.quantity) > 0 && cents(l.price) > 0) && !busy;

  const pickClient = async (id: string) => {
    setAccountId(id);
    const c = clients.find((x) => x.id === id);
    setEmail(c?.billingEmail ?? "");
    if (id && !c?.billingEmail) {
      try {
        const j = await call<{ email: string }>(`/api/billing?suggest=${encodeURIComponent(id)}`);
        setEmail((cur) => cur || j.email || "");
      } catch { /* leave it blank to type */ }
    }
  };
  const setLine = (i: number, patch: Partial<DraftLine>) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function save(send: boolean) {
    setBusy(send ? "send" : "draft");
    setErr("");
    try {
      const j = await call<{ invoice: Invoice }>("/api/billing", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId, email: email.trim(), daysUntilDue: days, memo, footer, send,
          lines: docLines.map((l) => ({ description: l.description.trim(), quantity: l.quantity, unitAmount: l.unitAmount })),
        }),
      });
      toast.success(send ? `Invoice ${j.invoice.number} sent to ${email.trim()}.` : "Saved as a draft.");
      onDone(j.invoice.id);
    } catch (e) {
      setErr(getErrorMessage(e, "Couldn't save the invoice."));
      setBusy(null);
      setConfirmSend(false);
    }
  }

  return (
    <Drawer
      open
      onClose={busy ? () => {} : onClose}
      width="xl"
      title="New invoice"
      subtitle="Stripe emails it to the client with a secure pay link and a PDF"
      footer={<>
        {err && <p className="mr-auto text-[13px] text-ink-rose">{err}</p>}
        {!err && <p className="mr-auto text-[13px] text-fg-muted">Total <span className="font-semibold text-fg tabular-nums">{money(total)}</span></p>}
        <button className="btn btn-secondary" onClick={() => save(false)} disabled={!ready}>{busy === "draft" ? <RefreshCw className="animate-spin" /> : <FileText />}Save draft</button>
        <button className="btn btn-primary" onClick={() => setConfirmSend(true)} disabled={!ready}><Send />Send invoice</button>
      </>}
    >
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] items-start">
        <div className="space-y-5 min-w-0">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <span className="field-label">Client</span>
              <Select value={accountId} onChange={pickClient} searchable placeholder="Choose a client" options={clients.map((c) => ({ value: c.id, label: c.name }))} />
            </div>
            <label className="block">
              <span className="field-label">Send to</span>
              <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="billing@client.com" />
            </label>
          </div>
          <div>
            <span className="field-label">Payment terms</span>
            <span className="segmented w-full overflow-x-auto">
              {TERMS.map((t) => (
                <button key={t.days} type="button" className="segmented-item flex-1 whitespace-nowrap" aria-pressed={days === t.days} onClick={() => setDays(t.days)}>{t.label}</button>
              ))}
            </span>
          </div>

          <div>
            <span className="field-label">Items</span>
            <div className="rounded-xl border border-line overflow-hidden">
              <div className="grid grid-cols-[minmax(0,1fr)_4rem_6.5rem_2rem] gap-2 px-3 py-2 bg-surface-2 text-[11px] font-medium uppercase tracking-wide text-fg-subtle">
                <span>Description</span><span>Qty</span><span>Price</span><span />
              </div>
              {lines.map((l, i) => (
                <div key={i} className="grid grid-cols-[minmax(0,1fr)_4rem_6.5rem_2rem] gap-2 px-3 py-2 border-t border-line items-center">
                  <input className="input" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="e.g. Hosted voice, 12 seats, December" autoFocus={i === lines.length - 1 && i > 0} />
                  <input className="input text-right tabular-nums" inputMode="numeric" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value.replace(/[^0-9]/g, "") })} />
                  <label className="relative">
                    <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-fg-subtle pointer-events-none">$</span>
                    <input className="input pl-5 text-right tabular-nums" inputMode="decimal" value={l.price} onChange={(e) => setLine(i, { price: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" />
                  </label>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 /></button>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLines((ls) => [...ls, blankLine()])}><Plus />Add a line</button>
              <div className="w-60">
                <Select value="" onChange={quickAdd} searchable placeholder="Add from the catalog"
                  options={CATALOG.filter((c) => prices?.[c.key]).map((c) => ({ value: c.key, label: `${c.kind === "plan" ? `${c.name} plan` : c.name} · ${money(prices?.[c.key] ?? 0)}` }))} />
              </div>
            </div>
          </div>

          <label className="block">
            <span className="field-label">Note to the client <span className="font-normal text-fg-subtle">(optional)</span></span>
            <textarea className="input min-h-20" value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="What this invoice covers, a PO number…" />
          </label>
          <label className="block">
            <span className="field-label">Footer</span>
            <textarea className="input min-h-16" value={footer} onChange={(e) => setFooter(e.target.value)} />
          </label>
        </div>

        <div className="lg:sticky lg:top-0 min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle mb-2 px-1">Preview</p>
          <InvoiceDocument
            number="Draft"
            billTo={client?.name ?? ""}
            billToEmail={email.trim()}
            issuedAt={now}
            dueAt={now + days * DAY}
            lines={docLines}
            memo={memo}
            footer={footer}
          />
        </div>
      </div>

      <ConfirmDialog
        open={confirmSend}
        variant="warning"
        title={`Send ${money(total)} to ${client?.name ?? "this client"}?`}
        description={`Stripe emails the invoice to ${email.trim()} with a pay link and PDF, ${days === 0 ? "due on receipt" : `due in ${days} days`}. It can't be edited once sent; void it and send a new one if it's wrong.`}
        confirmLabel="Send invoice"
        loading={busy === "send"}
        onConfirm={() => save(true)}
        onCancel={() => setConfirmSend(false)}
      />
    </Drawer>
  );
}

// ── One invoice ──────────────────────────────────────────────────────────

function InvoiceDrawer({ invoice: i, staff, onClose, onChanged }: { invoice: Invoice; staff: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<"void" | "paid" | "send" | null>(null);

  async function act(what: "send" | "void" | "paid") {
    setBusy(what);
    try {
      await call(`/api/billing/${i.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ do: what }) });
      toast.success(what === "send" ? (i.status === "draft" ? "Sent." : "Sent again.") : what === "paid" ? "Marked paid." : i.status === "draft" ? "Draft deleted." : "Voided.");
      setAsking(null);
      onChanged();
      if (what === "void" && i.status === "draft") onClose();
    } catch (e) {
      toast.error(getErrorMessage(e, "Couldn't do that."));
    } finally {
      setBusy(null);
    }
  }

  const unpaid = i.status === "open" || i.status === "overdue";
  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      title={i.status === "draft" ? `Draft for ${i.accountName}` : `Invoice ${i.number}`}
      subtitle={`${i.accountName} · ${money(i.total, i.currency)}`}
      footer={<div className="flex flex-wrap items-center gap-2 justify-end w-full">
        {staff && i.status === "draft" && <button className="btn btn-danger-ghost mr-auto" onClick={() => setAsking("void")}><Trash2 />Delete draft</button>}
        {staff && unpaid && <button className="btn btn-danger-ghost mr-auto" onClick={() => setAsking("void")}><Ban />Void</button>}
        {i.pdfUrl && <a className="btn btn-secondary" href={i.pdfUrl} target="_blank" rel="noreferrer"><FileDown />PDF</a>}
        {i.hostedUrl && staff && <button className="btn btn-secondary" onClick={() => navigator.clipboard.writeText(i.hostedUrl ?? "").then(() => toast.success("Pay link copied."))}><Copy />Pay link</button>}
        {staff && unpaid && <button className="btn btn-secondary" onClick={() => setAsking("paid")}><CheckCircle2 />Mark paid</button>}
        {staff && (i.status === "draft" || unpaid) && (
          <button className="btn btn-primary" onClick={() => setAsking("send")}>{busy === "send" ? <RefreshCw className="animate-spin" /> : <Send />}{i.status === "draft" ? "Send" : "Send again"}</button>
        )}
        {!staff && unpaid && i.hostedUrl && <a className="btn btn-primary" href={i.hostedUrl} target="_blank" rel="noreferrer"><CreditCard />Pay {money(i.amountRemaining, i.currency)}</a>}
      </div>}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 flex-wrap text-[13px]">
          <StatusBadge s={i.status} />
          {i.sentAt && <span className="text-fg-muted inline-flex items-center gap-1"><Send className="w-3.5 h-3.5" />Sent {day(i.sentAt)}</span>}
          {i.dueAt && unpaid && <span className={`inline-flex items-center gap-1 ${i.status === "overdue" ? "text-ink-rose" : "text-fg-muted"}`}><Clock3 className="w-3.5 h-3.5" />Due {day(i.dueAt)}</span>}
          {i.paidAt && <span className="text-ink-green inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" />Paid {day(i.paidAt)}</span>}
          {i.hostedUrl && <a className="text-ink-blue inline-flex items-center gap-1 ml-auto" href={i.hostedUrl} target="_blank" rel="noreferrer">Payment page <ExternalLink className="w-3.5 h-3.5" /></a>}
        </div>
        <InvoiceDocument
          number={i.number}
          status={i.status}
          billTo={i.accountName}
          billToEmail={i.customerEmail}
          issuedAt={i.sentAt ?? i.createdAt}
          dueAt={i.dueAt}
          lines={i.lines.map((l) => ({ description: l.description, quantity: l.quantity, unitAmount: l.unitAmount }))}
          memo={i.memo}
          footer={i.footer}
          amountPaid={i.amountPaid}
          currency={i.currency}
        />
      </div>

      <ConfirmDialog
        open={asking !== null}
        variant={asking === "void" ? "danger" : "warning"}
        title={asking === "void" ? (i.status === "draft" ? "Delete this draft?" : `Void invoice ${i.number}?`) : asking === "paid" ? `Mark ${i.number} paid?` : i.status === "draft" ? `Send ${money(i.total, i.currency)} to ${i.accountName}?` : `Send ${i.number} again?`}
        description={asking === "void"
          ? (i.status === "draft" ? "It was never sent, so the client won't notice." : "The client can no longer pay it, and it stays in the history as void. Send a new invoice if something was wrong.")
          : asking === "paid" ? "For a payment taken another way (cheque, cash, bank transfer). It closes the invoice without charging the client."
          : `Stripe emails it to ${i.customerEmail} with the pay link and PDF.`}
        confirmLabel={asking === "void" ? (i.status === "draft" ? "Delete draft" : "Void invoice") : asking === "paid" ? "Mark paid" : "Send"}
        loading={busy !== null}
        onConfirm={() => asking && act(asking)}
        onCancel={() => setAsking(null)}
      />
    </Drawer>
  );
}

// ── A client: their own invoices ─────────────────────────────────────────

function ClientBilling({ data }: { data: Loaded }) {
  const toast = useToast();
  const [openId, setOpenId] = useState<string | null>(null);
  const [portal, setPortal] = useState(false);
  const [yearStart] = useState(() => new Date(new Date().getFullYear(), 0, 1).getTime());
  const all = data.invoices;
  const unpaid = all.filter((i) => i.status === "open" || i.status === "overdue");
  const balance = unpaid.reduce((n, i) => n + i.amountRemaining, 0);
  const next = unpaid.filter((i) => i.dueAt).sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0))[0];
  const paidYear = all.filter((i) => i.status === "paid" && (i.paidAt ?? 0) >= yearStart).reduce((n, i) => n + i.amountPaid, 0);
  const open = all.find((i) => i.id === openId) ?? null;

  async function managePayments() {
    setPortal(true);
    try {
      const j = await call<{ url: string }>("/api/billing/portal", { method: "POST" });
      window.location.href = j.url;
    } catch (e) {
      toast.error(getErrorMessage(e, "Couldn't open payment settings."));
      setPortal(false);
    }
  }

  return (
    <div>
      <Header
        title="Billing"
        subtitle="Your Atlantis Utility invoices and payments"
        actions={data.billed && <button className="btn btn-secondary" onClick={managePayments} disabled={portal}>{portal ? <RefreshCw className="animate-spin" /> : <CreditCard />}Payment methods</button>}
      />
      <TestBanner on={data.testMode} />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-5">
        <StatCard label="Balance due" value={money(balance)} hint={unpaid.length ? `${unpaid.length} unpaid invoice${unpaid.length === 1 ? "" : "s"}` : "All paid up"} icon={Wallet} tone={balance ? "bg-tint-blue text-ink-blue" : "bg-tint-green text-ink-green"} />
        <StatCard label="Next due" value={next ? day(next.dueAt) : "—"} hint={next ? money(next.amountRemaining, next.currency) : "Nothing due"} icon={Clock3} tone={next?.status === "overdue" ? "bg-tint-rose text-ink-rose" : "bg-tint-slate text-ink-slate"} />
        <StatCard label="Paid this year" value={money(paidYear)} icon={CheckCircle2} tone="bg-tint-green text-ink-green" />
      </div>

      {data.subscription && <YourPlan s={data.subscription} />}

      <section className="card overflow-hidden">
        <div className="px-4 py-3 border-b border-line"><h2 className="section-title">Invoices</h2></div>
        {all.length === 0 && (
          <div className="px-4 py-14 text-center">
            <Receipt className="w-8 h-8 mx-auto text-fg-subtle" />
            <p className="mt-2 text-sm text-fg-muted">No invoices yet. When Atlantis bills you, they&apos;ll be here to view and pay.</p>
          </div>
        )}
        <ul className="divide-y divide-line">
          {all.map((i) => {
            const unpaidOne = i.status === "open" || i.status === "overdue";
            return (
              <li key={i.id} className="flex items-center gap-3 px-4 py-3 flex-wrap">
                <button type="button" onClick={() => setOpenId(i.id)} className="min-w-0 flex-1 text-left">
                  <span className="flex items-center gap-2">
                    <span className="text-sm font-medium text-fg tabular-nums">{i.number}</span>
                    <StatusBadge s={i.status} />
                  </span>
                  <span className="block text-xs text-fg-subtle mt-0.5">
                    Issued {day(i.sentAt ?? i.createdAt)}{unpaidOne && i.dueAt ? ` · due ${day(i.dueAt)}` : ""}{i.paidAt ? ` · paid ${day(i.paidAt)}` : ""}
                  </span>
                </button>
                <span className="text-sm font-semibold tabular-nums">{money(i.total, i.currency)}</span>
                <span className="flex items-center gap-1.5">
                  {i.pdfUrl && <a className="btn btn-ghost btn-sm btn-icon" href={i.pdfUrl} target="_blank" rel="noreferrer" aria-label="Download PDF" data-tip="PDF"><FileDown /></a>}
                  {unpaidOne && i.hostedUrl
                    ? <a className="btn btn-primary btn-sm" href={i.hostedUrl} target="_blank" rel="noreferrer"><CreditCard />Pay</a>
                    : <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOpenId(i.id)}>View</button>}
                </span>
              </li>
            );
          })}
        </ul>
      </section>
      <p className="text-[12px] text-fg-subtle mt-3 px-1">Payments are handled securely by Stripe; card and bank details never touch this portal.</p>

      {open && <InvoiceDrawer invoice={open} staff={false} onClose={() => setOpenId(null)} onChanged={() => {}} />}
    </div>
  );
}

/** A client's own monthly plan. */
function YourPlan({ s }: { s: Subscription }) {
  const plan = catalogItem(s.plan);
  const extras = s.lines.filter((l) => catalogItem(l.key)?.kind === "addon");
  return (
    <section className="card mb-5 overflow-hidden">
      <div className="px-5 py-4 border-b border-line flex items-center gap-3 flex-wrap">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">Your plan</p>
          <p className="text-lg font-semibold text-fg">{plan?.name ?? "Custom"} <span className="text-sm font-normal text-fg-muted">· {units(s.users, "user")}</span></p>
        </div>
        <StatusPill s={s} />
        <div className="text-right">
          <p className="text-xl font-bold tabular-nums text-fg">{money(s.monthly)}<span className="text-xs font-normal text-fg-subtle"> /mo</span></p>
          <p className="text-xs text-fg-subtle">{s.cancelAt ? `Ends ${day(s.cancelAt)}` : `Next bill ${day(s.nextBillAt)} · ${s.autopay ? "autopay" : "emailed invoice"}`}</p>
        </div>
      </div>
      <div className="px-5 py-3 grid gap-x-6 gap-y-1.5 sm:grid-cols-2 text-[13px]">
        {s.lines.map((l) => (
          <div key={l.key + l.name} className="flex justify-between gap-3">
            <span className="text-fg-muted">{catalogItem(l.key)?.kind === "plan" ? `${l.name} plan` : l.name} <span className="text-fg-subtle">× {l.quantity}</span></span>
            <span className="tabular-nums text-fg">{money(l.unitAmount * l.quantity)}</span>
          </div>
        ))}
      </div>
      {plan?.highlights && extras.length === 0 && (
        <p className="px-5 pb-4 text-xs text-fg-subtle">Includes {plan.highlights.slice(0, 4).join(", ").toLowerCase()} and more.</p>
      )}
    </section>
  );
}
