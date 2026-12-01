"use client";

import { useEffect, useState } from "react";
import { PhoneCall, PhoneIncoming, PhoneOutgoing, PauseCircle, ParkingSquare, ArrowRightLeft } from "lucide-react";
import { usePolling } from "@/lib/use-polling";
import { formatPhone } from "@/lib/utils";
import type { LiveCall } from "@/lib/inbox";

/**
 * The calls happening right now on the account's phone system, from
 * /api/calls/live (polled every few seconds while the tab is visible).
 *
 * Used by the Inbox (always shown) and the dashboard (only while someone is
 * on a call). The API answers only people who can open the Inbox, so the
 * caller decides whether to render it at all.
 */

interface Props {
  /** Extension -> person, for "Talking with Balijinder Singh (100)". */
  names?: Record<string, string>;
  /** A number -> a contact's name or the formatted number. */
  person?: (digits: string) => string;
  /** Render nothing while nobody is on a call (the dashboard). */
  hideWhenEmpty?: boolean;
  className?: string;
}

const POLL_MS = 5_000;

function elapsed(fromMs: number, now: number) {
  const s = Math.max(0, Math.floor((now - fromMs) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

const STATE: Record<LiveCall["state"], { label: string; tone: string; dot: string }> = {
  talking: { label: "On a call", tone: "bg-tint-green text-ink-green", dot: "bg-ink-green" },
  ringing: { label: "Ringing", tone: "bg-tint-amber text-ink-amber", dot: "bg-ink-amber" },
  held: { label: "On hold", tone: "bg-tint-slate text-ink-slate", dot: "bg-ink-slate" },
  parked: { label: "Parked", tone: "bg-tint-violet text-ink-violet", dot: "bg-ink-violet" },
};

export default function LiveCalls({ names = {}, person, hideWhenEmpty = false, className = "" }: Props) {
  const [calls, setCalls] = useState<LiveCall[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  async function load() {
    try {
      const r = await fetch("/api/calls/live", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      const b = await r.json();
      setCalls(Array.isArray(b.calls) ? b.calls : []);
      setFailed(false);
    } catch {
      setFailed(true);
      setCalls((c) => c ?? []);
    }
  }

  // The first read; later ones come from the poll. setState happens only
  // once the fetch answers.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(); }, []);
  usePolling(() => void load(), POLL_MS);
  // The timers tick every second while there's something to time.
  const live = (calls?.length ?? 0) > 0;
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);

  if (hideWhenEmpty && !live) return null;

  const ext = (e: string) => (e ? (names[e] ? `${names[e]} (${e})` : `Ext ${e}`) : "");
  const num = (d: string) => (person ? person(d) : formatPhone(d) || d);

  return (
    <section className={`card overflow-hidden ${className}`}>
      <header className="flex items-center justify-between gap-2 pl-5 pr-4 h-13 border-b border-line">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="relative flex w-2.5 h-2.5 shrink-0" aria-hidden>
            {live && <span className="absolute inset-0 rounded-full bg-ink-green opacity-60 animate-ping" />}
            <span className={`relative w-2.5 h-2.5 rounded-full ${live ? "bg-ink-green" : "bg-fg-faint"}`} />
          </span>
          <h2 className="section-title">Live calls</h2>
          {live && <span className="badge badge-green tabular-nums">{calls!.length}</span>}
        </div>
        <span className="text-xs text-fg-subtle">{failed ? "Couldn't refresh" : "Updates every few seconds"}</span>
      </header>

      {calls === null ? (
        <div className="px-5 py-4 flex items-center gap-3">
          <span className="w-9 h-9 rounded-full bg-surface-3 animate-pulse" />
          <span className="h-3 w-48 rounded bg-surface-3 animate-pulse" />
        </div>
      ) : !live ? (
        <p className="px-5 py-5 text-sm text-fg-muted">Nobody is on a call right now.</p>
      ) : (
        <ul className="divide-y divide-line">
          {calls!.map((c) => {
            const st = STATE[c.state];
            const Icon = c.state === "parked" ? ParkingSquare : c.state === "held" ? PauseCircle : c.direction === "in" ? PhoneIncoming : c.direction === "out" ? PhoneOutgoing : PhoneCall;
            const who =
              c.direction === "in" ? c.fromName || num(c.fromNumber) || "Unknown caller"
              : c.direction === "out" ? num(c.toNumber) || "Outgoing call"
              : ext(c.fromExtension);
            const callerNumber = c.direction === "in" && c.fromName && c.fromNumber ? formatPhone(c.fromNumber) : "";
            const where =
              c.state === "parked" ? `Parked at ${c.transfer?.to || c.toExtension}`
              : c.direction === "out" ? `${st.label} · from ${ext(c.fromExtension)}`
              : c.state === "ringing" ? `Ringing ${ext(c.toExtension)}`
              : `${st.label} with ${ext(c.toExtension) || "the auto attendant"}`;
            return (
              <li key={c.id} className="flex items-center gap-3 px-5 py-3">
                <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${st.tone}`}>
                  <Icon className="w-4 h-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-medium text-fg truncate">{who}</span>
                    {callerNumber && <span className="text-xs text-fg-subtle tabular-nums shrink-0 hidden sm:inline">{callerNumber}</span>}
                    {c.transfer && !c.transfer.parked && (
                      <span className="badge badge-amber shrink-0"><ArrowRightLeft className="w-3 h-3" /> Transferred</span>
                    )}
                  </span>
                  <span className="block text-[13px] text-fg-muted truncate mt-0.5">{where}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  <span className={`w-1.5 h-1.5 rounded-full ${st.dot} ${c.state === "ringing" ? "animate-pulse" : ""}`} aria-hidden />
                  <span className="text-[13px] font-medium text-fg tabular-nums">{elapsed(c.answeredAt ?? c.startedAt, now)}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
