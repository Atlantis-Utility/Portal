"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Plus, RefreshCw, Search, FileText, FileDown, Inbox, Send, Printer, AlertTriangle, Loader2,
  X, Paperclip, Upload, Camera, CheckCircle2, Clock3, ExternalLink, ChevronRight,
} from "lucide-react";
import Header from "@/components/layout/Header";
import StatCard from "@/components/ui/StatCard";
import Drawer from "@/components/ui/Drawer";
import Select from "@/components/ui/Select";
import { useToast } from "@/lib/toast";
import { usePolling } from "@/lib/use-polling";
import { formatPhone, getErrorMessage } from "@/lib/utils";

/** Faxes in and out of this account's fax numbers, through HumbleFax (lib/fax.ts). */

interface Fax {
  id: string;
  direction: "in" | "out";
  at: number;
  status: string;
  ourNumber: string;
  remote: string[];
  remoteName: string;
  pages: number;
  subject: string;
  sentBy: string;
  source: string;
  recipients?: Recipient[];
  lastError?: string;
  /** Sent by email through the phone system: no copy or delivery result here. */
  byEmail?: boolean;
  files?: string[];
}
interface Recipient {
  number: string;
  status: string;
  calls: Array<{ at: number; status: string; pagesSent: number; reason: string; seconds: number }>;
}
interface FaxLine { number: string; label: string; provider?: "humblefax" | "ipfax" }
interface Loaded { days: number; numbers: FaxLine[]; faxes: Fax[]; truncated: boolean }

const RANGES = [{ days: 7, label: "7 days" }, { days: 30, label: "30 days" }, { days: 90, label: "90 days" }] as const;
const MAX_BYTES = 4 * 1024 * 1024;
const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.rtf,.odt,.jpg,.jpeg,.png,.gif,.tif,.tiff,.heic,.heif,.webp";

/**
 * A photo, made fax-sized: a phone camera's 3-8 MB picture becomes a JPEG
 * about 2000px on its long side (a fax page is 1700 x 2200 at "Fine"), on
 * white, usually a few hundred KB. HEIC/WebP come out as JPEG, which the fax
 * service takes. createImageBitmap applies the photo's own rotation. Anything
 * that can't be decoded is sent as it is and the server decides.
 */
async function faxReadyImage(file: File, n: number): Promise<File> {
  const isImage = file.type.startsWith("image/") || /\.(jpe?g|png|heic|heif|webp|gif)$/i.test(file.name);
  if (!isImage || /\.(gif|tiff?)$/i.test(file.name)) return file;
  if (file.size < 700_000 && /\.(jpe?g|png)$/i.test(file.name)) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", 0.82));
    if (!blob) return file;
    const base = file.name.replace(/\.[^.]+$/, "").replace(/^image$/i, "");
    return new File([blob], `${base || `photo-${n}`}.jpg`, { type: "image/jpeg" });
  } catch {
    return file;
  }
}

const phone = (n: string) => formatPhone(n.replace(/^1(?=\d{10}$)/, "")) || n;
const dayLabel = (ms: number) => {
  const d = new Date(ms), today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
};
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function StatusBadge({ f }: { f: Fax }) {
  const s = f.status.toLowerCase();
  if (s === "in progress") return <span className="badge badge-blue inline-flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" />Sending</span>;
  if (s === "submitted") return <span className="badge badge-neutral">Sent</span>;
  if (s === "success") return <span className="badge badge-green">{f.direction === "in" ? "Received" : "Delivered"}</span>;
  if (s.startsWith("partial") || s === "partly sent") return <span className="badge badge-amber">{f.direction === "in" ? "Partial" : "Partly sent"}</span>;
  return <span className="badge badge-rose">Failed</span>;
}

export default function FaxPage() {
  const toast = useToast();
  const [days, setDays] = useState<number>(30);
  const [nonce, setNonce] = useState(0);
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dir, setDir] = useState<"all" | "in" | "out">("all");
  const [q, setQ] = useState("");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch(`/api/fax?days=${days}`, { cache: "no-store" })
      .then(async (r) => {
        const j = await r.json().catch(() => ({}));
        if (!alive) return;
        if (!r.ok) setError(j.error || `Couldn't load faxes (${r.status}).`);
        else { setData(j as Loaded); setError(null); }
      })
      .catch((e) => alive && setError(getErrorMessage(e, "Couldn't load faxes.")));
    return () => { alive = false; };
  }, [days, nonce]);
  const reload = () => setNonce((n) => n + 1);
  // New faxes, and sent ones finishing: quicker while one is still going out.
  const sending = Boolean(data?.faxes.some((f) => f.status === "in progress"));
  usePolling(reload, sending ? 8000 : 30000);

  const all = useMemo(() => data?.faxes ?? [], [data]);
  const keyOf = (f: Fax) => `${f.direction}${f.id}`;
  // Read from the latest poll, so an open fax updates while it's retried.
  const open = openKey ? all.find((f) => keyOf(f) === openKey) ?? null : null;
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, "");
    return all.filter((f) => {
      if (dir !== "all" && f.direction !== dir) return false;
      if (!needle) return true;
      return [f.remoteName, f.subject, f.sentBy].join(" ").toLowerCase().includes(needle)
        || (digits.length >= 3 && f.remote.some((n) => n.includes(digits)));
    });
  }, [all, dir, q]);
  const groups = useMemo(() => {
    const out: Array<{ day: string; faxes: Fax[] }> = [];
    for (const f of shown) {
      const day = dayLabel(f.at);
      if (out.at(-1)?.day !== day) out.push({ day, faxes: [] });
      out.at(-1)!.faxes.push(f);
    }
    return out;
  }, [shown]);

  const received = all.filter((f) => f.direction === "in");
  const sent = all.filter((f) => f.direction === "out");
  const failed = sent.filter((f) => f.status === "failure" || f.status === "partly sent").length;
  const noNumber = data && data.numbers.length === 0;

  return (
    <div>
      <Header
        title="Fax"
        subtitle={data?.numbers.length ? `Faxes in and out of ${data.numbers.map((n) => phone(n.number)).join(", ")}` : "Send and receive faxes"}
        actions={<button className="btn btn-primary" onClick={() => setComposing(true)} disabled={!data?.numbers.length}><Plus />New fax</button>}
      />

      <div className="space-y-5">
        {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
        {noNumber && (
          <div className="card p-6 flex items-start gap-3">
            <span className="w-9 h-9 rounded-lg bg-tint-amber text-ink-amber flex items-center justify-center shrink-0"><Printer className="w-4.5 h-4.5" /></span>
            <div>
              <p className="text-sm font-medium text-fg">No fax number on this account yet</p>
              <p className="text-[13px] text-fg-muted mt-0.5">Atlantis links a fax number to the account; faxes to and from it then show up here.</p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
          <StatCard label="Received" value={received.length} icon={Inbox} tone="bg-tint-green text-ink-green" loading={!data && !error} onClick={() => setDir("in")} active={dir === "in"} />
          <StatCard label="Sent" value={sent.length} icon={Send} tone="bg-tint-blue text-ink-blue" loading={!data && !error} onClick={() => setDir("out")} active={dir === "out"} />
          <StatCard label="Pages received" value={received.reduce((n, f) => n + f.pages, 0)} icon={FileText} tone="bg-tint-slate text-ink-slate" loading={!data && !error} />
          <StatCard label="Failed to send" value={failed} icon={AlertTriangle} tone={failed ? "bg-tint-rose text-ink-rose" : "bg-tint-slate text-ink-slate"} loading={!data && !error} />
        </div>

        <section className="card rounded-[18px] overflow-hidden">
          {/* One row of controls: what to show on the left, period, search
              and refresh on the right. */}
          <div className="px-5 py-3.5 border-b border-line-soft flex items-center gap-2.5 flex-wrap">
            <span className="segmented">
              {([["all", "All", all.length], ["in", "Received", received.length], ["out", "Sent", sent.length]] as const).map(([k, l, n]) => (
                <button key={k} type="button" className="segmented-item inline-flex items-center gap-1.5" aria-pressed={dir === k} onClick={() => setDir(k)}>
                  {l}{data && <span className="tabular-nums text-[11.5px] opacity-60">{n}</span>}
                </button>
              ))}
            </span>
            <div className="flex items-center gap-2 ml-auto w-full sm:w-auto">
              <div className="w-36 shrink-0">
                <Select value={String(days)} onChange={(v) => setDays(Number(v))} options={RANGES.map((r) => ({ value: String(r.days), label: `Last ${r.label}` }))} />
              </div>
              <label className="relative flex-1 sm:w-64 sm:flex-none">
                <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
                <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search faxes" aria-label="Search by number, name or subject" title="Search by number, name or subject" />
              </label>
              <button onClick={reload} className="btn btn-secondary btn-icon shrink-0" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
            </div>
          </div>

          {!data && !error && (
            <div className="divide-y divide-line-soft">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex items-center gap-3 px-5 py-4">
                  <span className="w-10 h-10 rounded-full bg-surface-3 animate-pulse" />
                  <span className="flex-1 space-y-1.5"><span className="block h-3 w-40 rounded bg-surface-3 animate-pulse" /><span className="block h-2.5 w-64 rounded bg-surface-3 animate-pulse" /></span>
                </div>
              ))}
            </div>
          )}
          {data && shown.length === 0 && (
            <div className="px-5 py-14 text-center">
              <span className="w-12 h-12 rounded-full bg-surface-3 flex items-center justify-center mx-auto mb-3"><Printer className="w-5 h-5 text-fg-subtle" /></span>
              <p className="text-sm font-medium text-fg-muted">{all.length ? "No faxes match your search." : `No faxes in the last ${days} days.`}</p>
            </div>
          )}

          {/* A timeline of fax sheets: one card per fax, grouped by day. */}
          {groups.length > 0 && (
            <div className="px-3 sm:px-5 py-4">
              {groups.map((g) => (
                <section key={g.day} className="relative pl-6 sm:pl-8 pb-2 last:pb-0">
                  {/* The rail and the day's marker. */}
                  <span aria-hidden className="absolute left-[7px] sm:left-[11px] top-2 bottom-0 w-px bg-line" />
                  <span aria-hidden className="absolute left-[3px] sm:left-[7px] top-[7px] w-[9px] h-[9px] rounded-full bg-surface border-2 border-fg-faint" />
                  <h3 className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.08em] text-fg-muted mb-3">
                    {g.day}
                    <span className="font-semibold normal-case tracking-normal text-fg-subtle">· {g.faxes.length} fax{g.faxes.length === 1 ? "" : "es"}</span>
                  </h3>
                  <ul className="space-y-3 pb-4">
                    {g.faxes.map((f) => <FaxCard key={`${f.direction}${f.id}`} f={f} onOpen={() => setOpenKey(keyOf(f))} />)}
                  </ul>
                </section>
              ))}
            </div>
          )}

          {data && all.length > 0 && (
            <p className="px-5 py-3 border-t border-line-soft bg-surface-2 text-[12px] text-fg-subtle">
              Showing {shown.length} of {all.length} fax{all.length === 1 ? "" : "es"} from the last {days} days{data.truncated ? " (the newest sent faxes only; pick a shorter period to see them all)" : ""}.
            </p>
          )}
        </section>
      </div>

      <FaxViewer fax={open} onClose={() => setOpenKey(null)} />
      {composing && data && (
        <Compose
          numbers={data.numbers}
          onClose={() => setComposing(false)}
          onSent={() => { setComposing(false); setDir("all"); toast.success("Fax on its way. It shows as Sending until it's delivered."); reload(); }}
        />
      )}
    </div>
  );
}

/** A page, or a small stack of them, with the count on it. */
function Sheet({ pages, tone }: { pages: number; tone: string }) {
  return (
    <span className="relative w-12 h-14 shrink-0" aria-hidden>
      {pages > 1 && <span className="absolute inset-0 translate-x-1.5 -translate-y-1 rounded-[6px] border border-line bg-surface-3" />}
      {pages > 2 && <span className="absolute inset-0 translate-x-[3px] -translate-y-[2px] rounded-[6px] border border-line bg-surface-2" />}
      <span className="absolute inset-0 rounded-[6px] border border-line bg-surface shadow-xs overflow-hidden">
        {/* folded corner */}
        <span className="absolute top-0 right-0 w-3 h-3 bg-surface-3 [clip-path:polygon(0_0,100%_100%,0_100%)]" />
        <span className="absolute left-2 right-3.5 top-2.5 h-[2px] rounded bg-line" />
        <span className="absolute left-2 right-2 top-[15px] h-[2px] rounded bg-line" />
        <span className="absolute left-2 right-4 top-[21px] h-[2px] rounded bg-line" />
        <span className={`absolute inset-x-0 bottom-0 h-5 flex items-center justify-center text-[10.5px] font-bold tabular-nums ${tone}`}>
          {pages || "–"}p
        </span>
      </span>
    </span>
  );
}

/** The status as a small stamp: tilted outline, uppercase. */
function Stamp({ f }: { f: Fax }) {
  const s = f.status.toLowerCase();
  const inbound = f.direction === "in";
  const [label, tone] =
    s === "in progress" ? ["Sending", "text-ink-blue border-ink-blue/50"]
    : s === "submitted" ? ["Sent", "text-fg-muted border-line-strong"]
    : s === "success" ? [inbound ? "Received" : "Delivered", "text-ink-green border-ink-green/50"]
    : s.startsWith("partial") || s === "partly sent" ? [inbound ? "Partial" : "Partly sent", "text-ink-amber border-ink-amber/50"]
    : ["Failed", "text-ink-rose border-ink-rose/50"];
  return (
    <span className={`inline-flex items-center gap-1 -rotate-[4deg] rounded-[5px] border-2 px-2 py-[1px] text-[11px] font-extrabold uppercase tracking-[0.1em] ${tone}`}>
      {s === "in progress" && <Loader2 className="w-3 h-3 animate-spin" />}
      {label}
    </span>
  );
}

function FaxCard({ f, onOpen }: { f: Fax; onOpen: () => void }) {
  const inbound = f.direction === "in";
  const who = inbound ? (f.remoteName || phone(f.remote[0] ?? "") || "Unknown sender") : f.remote.map(phone).join(", ") || "–";
  const meta = inbound
    ? [f.remoteName ? phone(f.remote[0] ?? "") : "", `to ${phone(f.ourNumber)}`]
    : [f.sentBy ? `Sent by ${f.sentBy}` : f.source === "email" ? "Sent by email" : "", f.subject ? `“${f.subject}”` : "", f.byEmail && f.files?.length ? `${f.files.length} file${f.files.length === 1 ? "" : "s"}` : ""];
  const failed = !inbound && f.lastError && f.status !== "success";
  // Every call HumbleFax made, oldest first, as dots.
  const calls = (f.recipients ?? []).flatMap((r) => r.calls).sort((x, y) => x.at - y.at);
  const dots = calls.length > 0 && (
    <span className="flex items-center gap-1" title={`${calls.length} call${calls.length === 1 ? "" : "s"} to deliver it`}>
      {calls.slice(-6).map((c, i) => (
        <span key={i} className={`w-2 h-2 rounded-full ${c.status === "success" ? "bg-ink-green" : c.status === "failure" ? "bg-ink-rose" : "bg-fg-faint animate-pulse"}`} />
      ))}
      <span className="text-[11px] text-fg-subtle tabular-nums ml-0.5">{calls.length} {calls.length === 1 ? "try" : "tries"}</span>
    </span>
  );
  const sheetTone = f.byEmail ? "bg-surface-2 text-fg-muted" : f.status === "success" ? "bg-tint-green text-ink-green" : f.status === "in progress" ? "bg-tint-blue text-ink-blue" : inbound ? "bg-tint-green text-ink-green" : "bg-tint-rose text-ink-rose";
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group w-full text-left rounded-[16px] border border-line bg-surface hover:border-line-strong hover:shadow-sm hover:-translate-y-px transition-[border-color,box-shadow,transform] p-3.5 sm:p-4 flex items-start gap-3 sm:gap-4"
      >
        <Sheet pages={f.pages} tone={sheetTone} />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-fg-subtle">
            {inbound ? <Inbox className="w-3.5 h-3.5 text-ink-green" /> : <Send className="w-3.5 h-3.5 text-brand-strong" />}
            {inbound ? "Incoming fax" : "Outgoing fax"}
            <span className="font-semibold normal-case tracking-normal">· {time(f.at)}</span>
          </span>
          <span className="block font-display text-[18px] font-bold tracking-[-0.01em] text-fg truncate tabular-nums mt-0.5">{who}</span>
          {meta.some(Boolean) && <span className="block text-[13px] text-fg-muted truncate">{meta.filter(Boolean).join(" · ")}</span>}
          {failed && (
            <span className="mt-2 flex items-start gap-1.5 text-[12.5px] text-ink-rose">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-px" />
              <span className="min-w-0">{f.status === "in progress" ? "Retrying: " : ""}{f.lastError}</span>
            </span>
          )}
          {/* On a phone the stamp and the tries sit under the details. */}
          <span className="sm:hidden mt-2.5 flex items-center gap-3"><Stamp f={f} />{dots}</span>
        </span>
        <span className="hidden sm:flex flex-col items-end gap-2.5 shrink-0 pl-2">
          <Stamp f={f} />
          {dots}
          <ChevronRight className="w-4 h-4 text-fg-faint group-hover:text-fg-muted transition-colors" />
        </span>
      </button>
    </li>
  );
}

function FaxViewer({ fax, onClose }: { fax: Fax | null; onClose: () => void }) {
  const url = fax ? `/api/fax/${fax.direction}/${fax.id}` : "";
  const inbound = fax?.direction === "in";
  return (
    <Drawer
      open={Boolean(fax)}
      onClose={onClose}
      width="xl"
      title={fax ? (inbound ? `Fax from ${fax.remoteName || phone(fax.remote[0] ?? "") || "unknown"}` : `Fax to ${fax.remote.map(phone).join(", ")}`) : ""}
      subtitle={fax ? (fax.byEmail ? when(fax.at) : `${when(fax.at)} · ${fax.pages} page${fax.pages === 1 ? "" : "s"}`) : undefined}
      footer={fax && !fax.byEmail && (
        <div className="flex items-center gap-2 justify-end">
          <a className="btn btn-secondary" href={url} target="_blank" rel="noreferrer"><ExternalLink />Open in a tab</a>
          <a className="btn btn-primary" href={`${url}?download`}><FileDown />Download PDF</a>
        </div>
      )}
    >
      {fax && (
        <div className="space-y-4">
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[13px]">
            <div><dt className="text-fg-subtle">{inbound ? "From" : "To"}</dt><dd className="text-fg">{fax.remote.map(phone).join(", ") || "–"}</dd></div>
            <div><dt className="text-fg-subtle">{inbound ? "To" : "From"}</dt><dd className="text-fg">{phone(fax.ourNumber)}</dd></div>
            <div><dt className="text-fg-subtle">Status</dt><dd><StatusBadge f={fax} /></dd></div>
            <div><dt className="text-fg-subtle">{inbound ? "Sender's ID" : "Sent by"}</dt><dd className="text-fg truncate">{(inbound ? fax.remoteName : fax.sentBy || (fax.source === "email" ? "Email" : "")) || "–"}</dd></div>
          </dl>
          {fax.subject && <p className="text-[13px] text-fg-muted"><span className="text-fg-subtle">Subject:</span> {fax.subject}</p>}
          {!inbound && fax.lastError && fax.status !== "success" && (
            <div className="rounded-lg px-4 py-3 bg-tint-rose text-ink-rose text-sm flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>
                <span className="font-medium">{fax.status === "in progress" ? "Not through yet. We're retrying." : "This fax didn't go through."}</span>{" "}
                The last call said: {fax.lastError}.
              </span>
            </div>
          )}
          {!inbound && fax.recipients && fax.recipients.length > 0 && <DeliveryLog recipients={fax.recipients} />}
          {fax.byEmail ? (
            <div className="rounded-xl border border-line px-4 py-4 space-y-3 text-[13px]">
              {fax.files && fax.files.length > 0 && (
                <div>
                  <p className="text-fg-subtle mb-1.5">Files sent</p>
                  <ul className="space-y-1">{fax.files.map((n, i) => <li key={i} className="flex items-center gap-2 text-fg"><FileText className="w-4 h-4 text-fg-subtle shrink-0" /><span className="truncate">{n}</span></li>)}</ul>
                </div>
              )}
              <p className="text-fg-muted">Handed to the phone system to fax out from {phone(fax.ourNumber)}. Whether it went through is emailed to this fax number&apos;s inbox, so no copy or delivery result shows here.</p>
            </div>
          ) : fax.status === "in progress"
            ? <p className="text-sm text-fg-muted rounded-lg bg-surface-2 px-4 py-10 text-center">Still sending. The copy appears here once it&apos;s through.</p>
            : <iframe key={url} src={url} title="Fax" className="w-full h-[70vh] rounded-lg border border-line bg-surface-2" />}
        </div>
      )}
    </Drawer>
  );
}

/** Every call HumbleFax made to each recipient: when, how it went, and why a call failed. */
function DeliveryLog({ recipients }: { recipients: Recipient[] }) {
  return (
    <section className="rounded-xl border border-line overflow-hidden">
      <h3 className="px-4 py-2.5 border-b border-line text-[13px] font-semibold text-fg">Delivery log</h3>
      <div className="divide-y divide-line">
        {recipients.map((r) => (
          <div key={r.number} className="px-4 py-3">
            <p className="flex items-center gap-2 text-[13px]">
              {r.status === "success" ? <CheckCircle2 className="w-4 h-4 text-ink-green" /> : r.status === "failure" ? <AlertTriangle className="w-4 h-4 text-ink-rose" /> : <Clock3 className="w-4 h-4 text-fg-subtle" />}
              <span className="font-medium text-fg">{phone(r.number)}</span>
              <span className="text-fg-subtle">· {r.status === "success" ? "delivered" : r.status === "failure" ? "failed" : "still trying"}{r.calls.length ? ` · ${r.calls.length} call${r.calls.length === 1 ? "" : "s"}` : ""}</span>
            </p>
            {r.calls.length === 0
              ? <p className="mt-2 ml-6 text-xs text-fg-subtle">Waiting for the first call.</p>
              : (
                <ol className="mt-2 ml-6 space-y-1.5">
                  {r.calls.map((c, i) => (
                    <li key={i} className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-2 text-xs">
                      <span className="text-fg-subtle tabular-nums">{c.at ? time(c.at) : "–"}</span>
                      <span className="min-w-0">
                        <span className={c.status === "success" ? "text-ink-green" : c.status === "failure" ? "text-ink-rose" : "text-fg-muted"}>
                          {c.status === "success" ? "Delivered" : c.status === "failure" ? "Failed" : "Calling"}
                        </span>
                        <span className="text-fg-subtle"> · {c.pagesSent} page{c.pagesSent === 1 ? "" : "s"} sent{c.seconds ? ` · ${c.seconds}s` : ""}</span>
                        {c.reason && <span className="block text-fg-muted break-words">{c.reason}</span>}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
          </div>
        ))}
      </div>
    </section>
  );
}

function Compose({ numbers, onClose, onSent }: { numbers: FaxLine[]; onClose: () => void; onSent: () => void }) {
  const [from, setFrom] = useState(numbers[0]?.number ?? "");
  const [to, setTo] = useState<string[]>([""]);
  const [files, setFiles] = useState<File[]>([]);
  const [cover, setCover] = useState(false);
  const [toName, setToName] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [preparing, setPreparing] = useState(false);
  // Previews for the pictures attached, released when they change.
  const previews = useMemo(() => files.map((f) => (f.type.startsWith("image/") ? URL.createObjectURL(f) : "")), [files]);
  useEffect(() => () => previews.forEach((u) => u && URL.revokeObjectURL(u)), [previews]);

  const total = files.reduce((n, f) => n + f.size, 0);
  const validTo = to.map((t) => t.replace(/\D/g, "")).filter((d) => d.length === 10 || (d.length === 11 && d.startsWith("1")));
  const badTo = to.some((t) => t.trim() && !validTo.includes(t.replace(/\D/g, "")));
  const ready = validTo.length > 0 && !badTo && (files.length > 0 || cover) && total <= MAX_BYTES && !busy && !preparing;

  const add = async (list: FileList | null) => {
    // Copy now: a FileList is live, and the input is cleared right after.
    const picked = list ? Array.from(list) : [];
    if (!picked.length) return;
    setPreparing(true);
    try {
      const start = files.length;
      const ready = await Promise.all(picked.map((f, i) => faxReadyImage(f, start + i + 1)));
      setFiles((prev) => [...prev, ...ready].slice(0, 10));
    } finally {
      setPreparing(false);
    }
  };

  const send = async () => {
    setBusy(true);
    setErr(null);
    const form = new FormData();
    form.append("from", from);
    validTo.forEach((t) => form.append("to", t));
    files.forEach((f) => form.append("files", f, f.name));
    form.append("cover", cover ? "1" : "0");
    if (cover) { form.append("toName", toName); form.append("subject", subject); form.append("message", message); }
    try {
      const r = await fetch("/api/fax", { method: "POST", body: form });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `Couldn't send (${r.status}).`);
      onSent();
    } catch (e) {
      setErr(getErrorMessage(e, "Couldn't send the fax."));
      setBusy(false);
    }
  };

  return (
    <Drawer
      open
      onClose={busy ? () => {} : onClose}
      title="New fax"
      subtitle="Sent from your fax number"
      footer={
        <div className="flex items-center gap-2 justify-end">
          <button className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={send} disabled={!ready}>{busy ? <Loader2 className="animate-spin" /> : <Send />}{busy ? "Sending…" : "Send fax"}</button>
        </div>
      }
    >
      <div className="space-y-5">
        {err && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{err}</p>}

        {numbers.find((n) => n.number === from)?.provider === "ipfax" && (
          <p className="text-[13px] rounded-lg px-4 py-3 bg-surface-2 text-fg-muted">
            This number faxes through the phone system. The delivery report goes to the fax number&apos;s email inbox instead of showing here.
          </p>
        )}
        {numbers.length > 1 && (
          <label className="block">
            <span className="field-label">From</span>
            <select className="input" value={from} onChange={(e) => setFrom(e.target.value)}>
              {numbers.map((n) => <option key={n.number} value={n.number}>{phone(n.number)}{n.label ? ` · ${n.label}` : ""}</option>)}
            </select>
          </label>
        )}

        <div>
          <span className="field-label">To</span>
          <div className="space-y-2">
            {to.map((t, i) => (
              <div key={i} className="flex items-center gap-2">
                <input
                  className="input" inputMode="tel" autoFocus={i === 0} value={t} placeholder="Fax number, e.g. (805) 555-0123"
                  onChange={(e) => setTo((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
                />
                {to.length > 1 && <button type="button" className="btn btn-ghost btn-icon" aria-label="Remove" onClick={() => setTo((prev) => prev.filter((_, j) => j !== i))}><X /></button>}
              </div>
            ))}
          </div>
          {badTo && <p className="text-xs text-ink-rose mt-1.5">Enter a 10-digit US or Canadian fax number.</p>}
          {to.length < 3 && <button type="button" className="btn btn-ghost btn-sm mt-1.5" onClick={() => setTo((p) => [...p, ""])}><Plus />Another recipient</button>}
        </div>

        <div>
          <span className="field-label">Documents</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button" onClick={() => camera.current?.click()} disabled={preparing}
              className="rounded-xl border border-line bg-surface hover:bg-surface-2 px-4 py-5 text-center transition-colors disabled:opacity-60"
            >
              <span className="w-10 h-10 mx-auto rounded-full bg-brand-tint text-brand-strong flex items-center justify-center"><Camera className="w-5 h-5" /></span>
              <span className="block text-sm font-semibold text-fg mt-2">Take a photo</span>
              <span className="block text-xs text-fg-subtle mt-0.5">Snap a page with your camera</span>
              <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
            </button>
            <div
              role="button" tabIndex={0}
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); void add(e.dataTransfer.files); }}
              onClick={() => input.current?.click()}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.current?.click(); } }}
              className={`rounded-xl border-2 border-dashed px-4 py-5 text-center cursor-pointer transition-colors ${drag ? "border-brand bg-brand-tint" : "border-line hover:bg-surface-2"}`}
            >
              <span className="w-10 h-10 mx-auto rounded-full bg-surface-3 text-fg-muted flex items-center justify-center"><Upload className="w-5 h-5" /></span>
              <span className="block text-sm font-semibold text-fg mt-2">Choose files</span>
              <span className="block text-xs text-fg-subtle mt-0.5">PDF, Word, Excel or photos, or drop them here</span>
              <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { void add(e.target.files); e.target.value = ""; }} />
            </div>
          </div>
          {preparing && <p className="text-xs text-fg-muted mt-2 flex items-center gap-1.5"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Getting the photo ready…</p>}
          {files.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {files.map((f, i) => (
                <li key={`${f.name}${i}`} className="flex items-center gap-3 rounded-lg border border-line px-3 py-2 text-sm">
                  {previews[i]
                    // A local preview (blob:), which next/image can't optimise.
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={previews[i]} alt="" className="w-10 h-12 rounded-md object-cover border border-line shrink-0 bg-surface-2" />
                    : <Paperclip className="w-4 h-4 text-fg-subtle shrink-0" />}
                  <span className="truncate text-fg">{f.name}</span>
                  <span className="ml-auto text-xs text-fg-subtle shrink-0">{size(f.size)}</span>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Remove ${f.name}`} data-tip="Remove" onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}><X /></button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-fg-subtle mt-2">4 MB in all. Photos are made fax-sized automatically.</p>
          {total > MAX_BYTES && <p className="text-xs text-ink-rose mt-1.5">That&apos;s {size(total)}; faxes can carry 4 MB at most.</p>}
        </div>

        <div className="rounded-xl border border-line">
          <label className="flex items-center justify-between gap-3 px-4 py-3 cursor-pointer">
            <span>
              <span className="block text-sm font-medium text-fg">Cover page</span>
              <span className="block text-xs text-fg-subtle">A first page with who it&apos;s for, a subject and a note</span>
            </span>
            <input type="checkbox" className="w-4 h-4 accent-(--color-brand)" checked={cover} onChange={(e) => setCover(e.target.checked)} />
          </label>
          {cover && (
            <div className="px-4 pb-4 space-y-3 border-t border-line pt-3">
              <label className="block"><span className="field-label">Attention</span><input className="input" value={toName} onChange={(e) => setToName(e.target.value)} placeholder="Who it's for" /></label>
              <label className="block"><span className="field-label">Subject</span><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} /></label>
              <label className="block"><span className="field-label">Note</span><textarea className="input min-h-24" value={message} onChange={(e) => setMessage(e.target.value)} /></label>
            </div>
          )}
        </div>
      </div>
    </Drawer>
  );
}
