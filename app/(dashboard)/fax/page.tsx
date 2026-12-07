"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Plus, RefreshCw, Search, FileText, FileDown, Inbox, Send, Printer, AlertTriangle, Loader2,
  X, Paperclip, Upload, CheckCircle2, Clock3, ExternalLink,
} from "lucide-react";
import Header from "@/components/layout/Header";
import StatCard from "@/components/ui/StatCard";
import Drawer from "@/components/ui/Drawer";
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
}
interface Recipient {
  number: string;
  status: string;
  calls: Array<{ at: number; status: string; pagesSent: number; reason: string; seconds: number }>;
}
interface Loaded { days: number; numbers: Array<{ number: string; label: string }>; faxes: Fax[]; truncated: boolean }

const RANGES = [{ days: 7, label: "7 days" }, { days: 30, label: "30 days" }, { days: 90, label: "90 days" }] as const;
const MAX_BYTES = 4 * 1024 * 1024;
const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.rtf,.odt,.jpg,.jpeg,.png,.gif,.tif,.tiff";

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

        <section className="card overflow-hidden">
          <div className="px-4 py-3 border-b border-line flex items-center gap-2 flex-wrap">
            <span className="segmented">
              {([["all", "All"], ["in", "Received"], ["out", "Sent"]] as const).map(([k, l]) => (
                <button key={k} type="button" className="segmented-item" aria-pressed={dir === k} onClick={() => setDir(k)}>{l}</button>
              ))}
            </span>
            <span className="segmented">
              {RANGES.map((r) => (
                <button key={r.days} type="button" className="segmented-item" aria-pressed={days === r.days} onClick={() => setDays(r.days)}>{r.label}</button>
              ))}
            </span>
            <label className="relative ml-auto w-full sm:w-64">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
              <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number, name or subject" />
            </label>
            <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
          </div>

          <div className="hidden md:grid grid-cols-[5.5rem_minmax(0,1.6fr)_minmax(0,1fr)_4.5rem_6.5rem_2.5rem] gap-3 px-4 py-2 border-b border-line text-[11px] font-medium uppercase tracking-wide text-fg-subtle">
            <span>Time</span><span>From / to</span><span>Details</span><span className="text-right">Pages</span><span>Status</span><span />
          </div>

          {!data && !error && <p className="px-4 py-12 text-center text-sm text-fg-subtle">Loading faxes…</p>}
          {data && shown.length === 0 && (
            <div className="px-4 py-14 text-center">
              <Printer className="w-8 h-8 mx-auto text-fg-subtle" />
              <p className="mt-2 text-sm text-fg-muted">{all.length ? "No faxes match." : `No faxes in the last ${days} days.`}</p>
            </div>
          )}

          {groups.map((g) => (
            <Fragment key={g.day}>
              <div className="px-4 py-1.5 bg-surface-2/70 border-b border-line text-[12px] font-semibold text-fg-muted">{g.day} <span className="font-normal text-fg-subtle">· {g.faxes.length}</span></div>
              <ul className="divide-y divide-line border-b border-line last:border-b-0">
                {g.faxes.map((f) => {
                  const inbound = f.direction === "in";
                  const who = inbound ? (f.remoteName || phone(f.remote[0] ?? "") || "Unknown sender") : f.remote.map(phone).join(", ") || "–";
                  const whoSub = inbound ? (f.remoteName ? phone(f.remote[0] ?? "") : "") : "";
                  const details = inbound ? `to ${phone(f.ourNumber)}` : [f.subject, f.sentBy && `by ${f.sentBy}`].filter(Boolean).join(" · ") || (f.source === "email" ? "Sent by email" : "");
                  return (
                    <li key={`${f.direction}${f.id}`}>
                      <button type="button" onClick={() => setOpenKey(keyOf(f))} className="w-full text-left grid grid-cols-[2rem_minmax(0,1fr)_auto] md:grid-cols-[5.5rem_minmax(0,1.6fr)_minmax(0,1fr)_4.5rem_6.5rem_2.5rem] items-center gap-x-3 px-4 py-2.5 hover:bg-surface-2/60 transition-colors">
                        <span className="flex items-center gap-2">
                          <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${inbound ? "bg-tint-green text-ink-green" : "bg-tint-blue text-ink-blue"}`}>{inbound ? <Inbox className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}</span>
                          <span className="hidden md:inline text-[13px] text-fg-muted tabular-nums">{time(f.at)}</span>
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm text-fg truncate"><span className="text-fg-subtle">{inbound ? "From " : "To "}</span>{who}</span>
                          <span className="block text-xs text-fg-subtle truncate">
                            <span className="md:hidden">{time(f.at)} · {f.pages} page{f.pages === 1 ? "" : "s"} · </span>{whoSub}
                          </span>
                          {!inbound && f.lastError && f.status !== "success" && (
                            <span className="flex items-center gap-1 text-xs text-ink-rose truncate">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              <span className="truncate">{f.status === "in progress" ? "Retrying: " : ""}{f.lastError}</span>
                            </span>
                          )}
                        </span>
                        <span className="hidden md:block text-[13px] text-fg-muted truncate">{details}</span>
                        <span className="hidden md:block text-[13px] text-fg-muted tabular-nums text-right">{f.pages || "–"}</span>
                        <span><StatusBadge f={f} /></span>
                        <span className="hidden md:flex justify-end text-fg-subtle"><FileText className="w-4 h-4" /></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Fragment>
          ))}

          {data && all.length > 0 && (
            <p className="px-4 py-2.5 border-t border-line text-xs text-fg-subtle">
              Showing {shown.length} of {all.length} faxes from the last {days} days{data.truncated ? " (the newest sent faxes only; pick a shorter period to see them all)" : ""}.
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

function FaxViewer({ fax, onClose }: { fax: Fax | null; onClose: () => void }) {
  const url = fax ? `/api/fax/${fax.direction}/${fax.id}` : "";
  const inbound = fax?.direction === "in";
  return (
    <Drawer
      open={Boolean(fax)}
      onClose={onClose}
      width="xl"
      title={fax ? (inbound ? `Fax from ${fax.remoteName || phone(fax.remote[0] ?? "") || "unknown"}` : `Fax to ${fax.remote.map(phone).join(", ")}`) : ""}
      subtitle={fax ? `${when(fax.at)} · ${fax.pages} page${fax.pages === 1 ? "" : "s"}` : undefined}
      footer={fax && (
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
                <span className="font-medium">{fax.status === "in progress" ? "Not through yet, HumbleFax is retrying." : "This fax didn't go through."}</span>{" "}
                The last call said: {fax.lastError}.
              </span>
            </div>
          )}
          {!inbound && fax.recipients && fax.recipients.length > 0 && <DeliveryLog recipients={fax.recipients} />}
          {fax.status === "in progress"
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

function Compose({ numbers, onClose, onSent }: { numbers: Array<{ number: string; label: string }>; onClose: () => void; onSent: () => void }) {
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

  const total = files.reduce((n, f) => n + f.size, 0);
  const validTo = to.map((t) => t.replace(/\D/g, "")).filter((d) => d.length === 10 || (d.length === 11 && d.startsWith("1")));
  const badTo = to.some((t) => t.trim() && !validTo.includes(t.replace(/\D/g, "")));
  const ready = validTo.length > 0 && !badTo && (files.length > 0 || cover) && total <= MAX_BYTES && !busy;

  const add = (list: FileList | null) => {
    // Copy now: a FileList is live, and the input is cleared right after.
    const picked = list ? Array.from(list) : [];
    if (!picked.length) return;
    setFiles((prev) => [...prev, ...picked].slice(0, 10));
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
      subtitle="Sent through HumbleFax from your fax number"
      footer={
        <div className="flex items-center gap-2 justify-end">
          <button className="btn btn-secondary" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="btn btn-primary" onClick={send} disabled={!ready}>{busy ? <Loader2 className="animate-spin" /> : <Send />}{busy ? "Sending…" : "Send fax"}</button>
        </div>
      }
    >
      <div className="space-y-5">
        {err && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{err}</p>}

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
          <div
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }}
            onClick={() => input.current?.click()}
            className={`rounded-xl border-2 border-dashed px-4 py-6 text-center cursor-pointer transition-colors ${drag ? "border-brand bg-tint-blue" : "border-line hover:bg-surface-2"}`}
          >
            <Upload className="w-5 h-5 mx-auto text-fg-subtle" />
            <p className="text-sm text-fg mt-1.5">Drop files here or <span className="text-ink-blue font-medium">choose</span></p>
            <p className="text-xs text-fg-subtle mt-0.5">PDF, Word, Excel or images · 4 MB in all</p>
            <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
          </div>
          {files.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {files.map((f, i) => (
                <li key={`${f.name}${i}`} className="flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-sm">
                  <Paperclip className="w-4 h-4 text-fg-subtle shrink-0" />
                  <span className="truncate text-fg">{f.name}</span>
                  <span className="ml-auto text-xs text-fg-subtle shrink-0">{size(f.size)}</span>
                  <button type="button" className="btn btn-ghost btn-icon btn-sm" aria-label={`Remove ${f.name}`} onClick={() => setFiles((p) => p.filter((_, j) => j !== i))}><X /></button>
                </li>
              ))}
            </ul>
          )}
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
