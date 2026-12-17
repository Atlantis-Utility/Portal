/**
 * An invoice laid out as a document: who it's from and to, its number and
 * dates, the lines, the totals and any note. Used for the live preview while
 * building one and when opening a sent one. Stripe emails its own copy (and
 * PDF) with the same content.
 */

export interface DocLine { description: string; quantity: number; unitAmount: number }

export const money = (cents: number, currency = "usd") =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: currency.toUpperCase() }).format((cents || 0) / 100);

const day = (ms: number | null | undefined) =>
  ms ? new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";

const STAMP: Record<string, { label: string; tone: string }> = {
  paid: { label: "Paid", tone: "text-ink-green border-ink-green" },
  void: { label: "Void", tone: "text-fg-subtle border-fg-subtle" },
  overdue: { label: "Overdue", tone: "text-ink-rose border-ink-rose" },
  uncollectible: { label: "Uncollectible", tone: "text-ink-amber border-ink-amber" },
};

export default function InvoiceDocument({
  number, status, billTo, billToEmail, issuedAt, dueAt, lines, memo, footer, amountPaid = 0, currency = "usd",
}: {
  number: string;
  status?: string;
  billTo: string;
  billToEmail?: string;
  issuedAt: number | null;
  dueAt: number | null;
  lines: DocLine[];
  memo?: string;
  footer?: string;
  amountPaid?: number;
  currency?: string;
}) {
  const subtotal = lines.reduce((n, l) => n + Math.round((l.quantity || 0) * (l.unitAmount || 0)), 0);
  const due = Math.max(0, subtotal - amountPaid);
  const stamp = status ? STAMP[status] : undefined;

  return (
    <article className="relative bg-surface text-fg rounded-xl border border-line shadow-sm overflow-hidden">
      <div className="h-1.5 bg-brand" />
      <div className="p-6 sm:p-8 space-y-7">
        {stamp && (
          <span className={`absolute right-6 top-20 rotate-[-8deg] border-2 rounded-md px-3 py-1 text-sm font-bold uppercase tracking-widest opacity-80 ${stamp.tone}`}>{stamp.label}</span>
        )}

        <header className="flex items-start justify-between gap-6 flex-wrap">
          <div>
            <p className="text-lg font-bold tracking-tight">Atlantis Utility</p>
            <p className="text-[12px] text-fg-muted mt-0.5">Voice · Internet · Managed IT</p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-light tracking-[0.2em] uppercase text-fg-muted">Invoice</p>
            <p className="text-[13px] font-semibold mt-1 tabular-nums">{number}</p>
          </div>
        </header>

        <section className="grid grid-cols-2 sm:grid-cols-3 gap-5 text-[13px]">
          <div className="col-span-2 sm:col-span-1">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle mb-1">Bill to</p>
            <p className="font-medium">{billTo || "Choose a client"}</p>
            {billToEmail && <p className="text-fg-muted break-all">{billToEmail}</p>}
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle mb-1">Issued</p>
            <p>{day(issuedAt)}</p>
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-fg-subtle mb-1">Due</p>
            <p>{day(dueAt)}</p>
          </div>
        </section>

        <section>
          <div className="grid grid-cols-[minmax(0,1fr)_3.5rem_6rem_6.5rem] gap-3 pb-2 border-b border-line text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">
            <span>Description</span><span className="text-right">Qty</span><span className="text-right">Price</span><span className="text-right">Amount</span>
          </div>
          {lines.length === 0 && <p className="py-6 text-center text-[13px] text-fg-subtle">No lines yet</p>}
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[minmax(0,1fr)_3.5rem_6rem_6.5rem] gap-3 py-2.5 border-b border-line-soft text-[13px]">
              <span className="break-words">{l.description || <span className="text-fg-subtle italic">Description</span>}</span>
              <span className="text-right tabular-nums">{l.quantity || 0}</span>
              <span className="text-right tabular-nums">{money(l.unitAmount, currency)}</span>
              <span className="text-right tabular-nums font-medium">{money(Math.round((l.quantity || 0) * (l.unitAmount || 0)), currency)}</span>
            </div>
          ))}
          <div className="ml-auto mt-4 w-full max-w-64 space-y-1.5 text-[13px]">
            <div className="flex justify-between"><span className="text-fg-muted">Subtotal</span><span className="tabular-nums">{money(subtotal, currency)}</span></div>
            {amountPaid > 0 && <div className="flex justify-between"><span className="text-fg-muted">Paid</span><span className="tabular-nums">−{money(amountPaid, currency)}</span></div>}
            <div className="flex justify-between items-baseline pt-2 border-t border-line">
              <span className="font-semibold">Amount due</span>
              <span className="text-lg font-bold tabular-nums">{money(due, currency)}</span>
            </div>
          </div>
        </section>

        {(memo || footer) && (
          <section className="space-y-3 text-[13px]">
            {memo && <p className="whitespace-pre-wrap text-fg-muted">{memo}</p>}
            {footer && <p className="whitespace-pre-wrap text-[12px] text-fg-subtle border-t border-line pt-3">{footer}</p>}
          </section>
        )}
      </div>
    </article>
  );
}
