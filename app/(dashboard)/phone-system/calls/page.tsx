"use client";

import { Fragment, useMemo, useState } from "react";
import {
  RefreshCw, Search, PhoneIncoming, PhoneOutgoing, PhoneMissed, Voicemail, ArrowRightLeft, Phone,
  PhoneCall, Clock, Play, X, Download,
} from "lucide-react";
import StatCard from "@/components/ui/StatCard";
import { usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { formatPhone } from "@/lib/utils";

/** Every call on a customer's phone system: who called whom, how it ended, and its recording. */

interface Call {
  id: string;
  at: number;
  direction: "in" | "out" | "internal";
  answered: boolean;
  voicemail: boolean;
  talkSec: number;
  fromName: string;
  fromNumber: string;
  fromExtension: string;
  toNumber: string;
  toExtension: string;
  transcribed: boolean;
  transfer: { to: string; by: string; parked: boolean } | null;
  featureCode: string | null;
}
interface Loaded { calls: Call[]; days: number; truncated: boolean; names: Record<string, string> }

type Result = "answered" | "missed" | "voicemail";
const resultOf = (c: Call): Result => (c.voicemail ? "voicemail" : c.answered ? "answered" : "missed");

const RANGES = [{ days: 1, label: "Today" }, { days: 7, label: "7 days" }, { days: 31, label: "31 days" }] as const;

const dur = (s: number) => (s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`);
const dayLabel = (ms: number) => {
  const d = new Date(ms), today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
};
const time = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

export default function CallHistoryPage() {
  const { query } = usePbx();
  const [days, setDays] = useState<number>(7);
  const { data, error, reload } = usePbxData<Loaded>(`/api/pbx/calls?days=${days}`);
  const [dir, setDir] = useState<"all" | Call["direction"]>("all");
  const [result, setResult] = useState<"all" | Result>("all");
  const [q, setQ] = useState("");
  const [playing, setPlaying] = useState<string | null>(null);

  const names = useMemo(() => data?.names ?? {}, [data]);
  const ext = (e: string) => (e ? `${e}${names[e] ? ` · ${names[e]}` : ""}` : "");

  // Star codes (pickups and the like) aren't calls to anyone; leave them out.
  const all = useMemo(() => (data?.calls ?? []).filter((c) => !c.featureCode), [data]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, "");
    return all.filter((c) => {
      if (dir !== "all" && c.direction !== dir) return false;
      if (result !== "all" && resultOf(c) !== result) return false;
      if (!needle) return true;
      const text = [c.fromName, c.fromExtension, c.toExtension, names[c.fromExtension], names[c.toExtension]].join(" ").toLowerCase();
      return text.includes(needle) || (digits.length >= 3 && `${c.fromNumber} ${c.toNumber}`.includes(digits));
    });
  }, [all, dir, result, q, names]);

  const inbound = all.filter((c) => c.direction === "in");
  const missed = inbound.filter((c) => resultOf(c) === "missed").length;
  const talked = all.filter((c) => c.answered && c.talkSec > 0);
  const avg = talked.length ? Math.round(talked.reduce((n, c) => n + c.talkSec, 0) / talked.length) : 0;

  // Rows grouped under a heading per day.
  const groups = useMemo(() => {
    const out: Array<{ day: string; calls: Call[] }> = [];
    for (const c of shown) {
      const day = dayLabel(c.at);
      if (out.at(-1)?.day !== day) out.push({ day, calls: [] });
      out.at(-1)!.calls.push(c);
    }
    return out;
  }, [shown]);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-[17px] font-semibold text-fg">Call history</h2>
          <p className="text-[13px] text-fg-muted">Every call on this phone system: who called whom, how it ended, and the recording.</p>
        </div>
        <div className="flex items-center gap-2">
          <span className="segmented">
            {RANGES.map((r) => (
              <button key={r.days} type="button" className="segmented-item" aria-pressed={days === r.days} onClick={() => { setDays(r.days); setPlaying(null); }}>{r.label}</button>
            ))}
          </span>
          <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
        </div>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}

      <div className="grid grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard label="Calls" value={all.length} icon={PhoneCall} tone="bg-tint-blue text-ink-blue" loading={!data} />
        <StatCard label="Incoming" value={inbound.length} icon={PhoneIncoming} tone="bg-tint-green text-ink-green" loading={!data} />
        <StatCard label="Missed incoming" value={missed} icon={PhoneMissed} tone={missed ? "bg-tint-rose text-ink-rose" : "bg-tint-slate text-ink-slate"} loading={!data} onClick={() => { setDir("in"); setResult("missed"); }} />
        <StatCard label="Average talk time" value={avg ? dur(avg) : "–"} icon={Clock} tone="bg-tint-amber text-ink-amber" loading={!data} />
      </div>

      <section className="card overflow-hidden">
        <div className="px-4 py-3 border-b border-line flex items-center gap-2 flex-wrap">
          <span className="segmented max-w-full overflow-x-auto">
            {([["all", "All"], ["in", "Incoming"], ["out", "Outgoing"], ["internal", "Internal"]] as const).map(([k, l]) => (
              <button key={k} type="button" className="segmented-item" aria-pressed={dir === k} onClick={() => setDir(k)}>{l}</button>
            ))}
          </span>
          <span className="segmented max-w-full overflow-x-auto">
            {([["all", "Any result"], ["answered", "Answered"], ["missed", "Missed"], ["voicemail", "Voicemail"]] as const).map(([k, l]) => (
              <button key={k} type="button" className="segmented-item" aria-pressed={result === k} onClick={() => setResult(k)}>{l}</button>
            ))}
          </span>
          <label className="relative ml-auto w-full sm:w-64">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-fg-subtle pointer-events-none" />
            <input className="input pl-9" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Number, name or extension" />
          </label>
        </div>

        <div className="hidden md:grid grid-cols-[5.5rem_minmax(0,1.3fr)_minmax(0,1.2fr)_6.5rem_5rem_3rem] gap-3 px-4 py-2 border-b border-line text-[11px] font-medium uppercase tracking-wide text-fg-subtle">
          <span>Time</span><span>From</span><span>To</span><span>Result</span><span className="text-right">Talk</span><span />
        </div>

        {!data && !error && <p className="px-4 py-12 text-center text-sm text-fg-subtle">Loading calls…</p>}
        {data && shown.length === 0 && <p className="px-4 py-12 text-center text-sm text-fg-muted">{all.length ? "No calls match these filters." : "No calls in this period."}</p>}

        {groups.map((g) => (
          <Fragment key={g.day}>
            <div className="px-4 py-1.5 bg-surface-2/70 border-b border-line text-[12px] font-semibold text-fg-muted">{g.day} <span className="font-normal text-fg-subtle">· {g.calls.length}</span></div>
            <ul className="divide-y divide-line border-b border-line last:border-b-0">
              {g.calls.map((c) => {
                const r = resultOf(c);
                const Icon = c.direction === "in" ? (r === "missed" ? PhoneMissed : r === "voicemail" ? Voicemail : PhoneIncoming) : c.direction === "out" ? PhoneOutgoing : Phone;
                const tone = r === "missed" && c.direction === "in" ? "bg-tint-rose text-ink-rose" : r === "voicemail" ? "bg-tint-amber text-ink-amber" : c.direction === "in" ? "bg-tint-green text-ink-green" : c.direction === "out" ? "bg-tint-blue text-ink-blue" : "bg-surface-2 text-fg-muted";
                const from = c.direction === "in"
                  ? { main: c.fromName && !/^\+?\d+$/.test(c.fromName) ? c.fromName : formatPhone(c.fromNumber) || c.fromNumber || "Unknown", sub: c.fromName && !/^\+?\d+$/.test(c.fromName) ? formatPhone(c.fromNumber) : "" }
                  : { main: ext(c.fromExtension) || c.fromName || "–", sub: "" };
                const to = c.direction === "out"
                  ? { main: formatPhone(c.toNumber) || c.toNumber || "–", sub: "" }
                  : { main: ext(c.toExtension) || formatPhone(c.toNumber) || "–", sub: c.direction === "in" && c.toNumber && c.toExtension ? `via ${formatPhone(c.toNumber)}` : "" };
                return (
                  <li key={c.id}>
                    <div className="grid grid-cols-[2rem_minmax(0,1fr)_auto] md:grid-cols-[5.5rem_minmax(0,1.3fr)_minmax(0,1.2fr)_6.5rem_5rem_3rem] items-center gap-x-3 gap-y-1 px-4 py-2.5 hover:bg-surface-2/60 transition-colors">
                      <span className="flex items-center gap-2 md:order-none">
                        <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${tone}`}><Icon className="w-3.5 h-3.5" /></span>
                        <span className="hidden md:inline text-[13px] text-fg-muted tabular-nums">{time(c.at)}</span>
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm text-fg truncate">{from.main}</span>
                        <span className="block text-xs text-fg-subtle truncate">
                          <span className="md:hidden">{time(c.at)} · to {to.main} · </span>
                          {from.sub}
                          {c.transfer && <span className="inline-flex items-center gap-1"><ArrowRightLeft className="w-3 h-3" />{c.transfer.parked ? "parked" : "transferred"}{c.transfer.by ? ` by ${ext(c.transfer.by)}` : ""}</span>}
                        </span>
                      </span>
                      <span className="hidden md:block min-w-0">
                        <span className="block text-sm text-fg truncate">{to.main}</span>
                        {to.sub && <span className="block text-xs text-fg-subtle truncate">{to.sub}</span>}
                      </span>
                      <span className="hidden md:block">
                        {r === "answered" ? <span className="badge badge-green">Answered</span> : r === "voicemail" ? <span className="badge badge-amber">Voicemail</span> : <span className="badge badge-rose">Missed</span>}
                      </span>
                      <span className="text-[13px] text-fg-muted tabular-nums text-right">{c.talkSec ? dur(c.talkSec) : "–"}</span>
                      <span className="hidden md:flex justify-end">
                        {c.transcribed && c.answered && (
                          <button onClick={() => setPlaying(playing === c.id ? null : c.id)} className="btn btn-sm btn-ghost btn-icon" aria-label="Play the recording" data-tip={playing === c.id ? "Close" : "Play the recording"}>
                            {playing === c.id ? <X /> : <Play />}
                          </button>
                        )}
                      </span>
                    </div>
                    {playing === c.id && (
                      <div className="px-4 pb-3 flex items-center gap-2">
                        <audio controls autoPlay preload="none" className="w-full h-9" src={`/api/pbx/calls/${c.id}/recording?${query}`} />
                        <a href={`/api/pbx/calls/${c.id}/recording?${query}`} download className="btn btn-sm btn-ghost btn-icon" aria-label="Download" data-tip="Download"><Download /></a>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </Fragment>
        ))}

        {data && (
          <p className="px-4 py-2.5 border-t border-line text-xs text-fg-subtle">
            Showing {shown.length} of {all.length} calls{data.truncated ? ` (the newest ${all.length}; pick a shorter period to see every call)` : ""}.
          </p>
        )}
      </section>
    </div>
  );
}
