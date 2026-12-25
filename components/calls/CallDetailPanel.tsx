"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Sparkles, FileText, RefreshCw, AlertCircle, ListTodo, CircleCheck, Mail, Send, X, Lightbulb, Wand2 } from "lucide-react";
import PersonAvatar from "@/components/ui/PersonAvatar";
import { useAuth } from "@/lib/auth-context";
import { avatarIdFor } from "@/lib/avatars";
import { findPerson, useTeam } from "@/lib/use-team";
import { useToast } from "@/lib/toast";
import AudioPlayer, { type AudioPlayerHandle } from "@/components/ui/AudioPlayer";
import type { CallDetail, CallSummary } from "@/lib/call-intel";
import { formatPhone } from "@/lib/utils";

/**
 * A call's recording, AI summary and transcript, opened from the Inbox or
 * the phone's Recents. The summary is asked for once the details arrive;
 * the server writes it once per call and keeps it.
 */

const stamp = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/** Who said a line, as people read it: a name, or the outside number formatted. */
const speakerName = (l: { speaker: string; internal: boolean }) =>
  l.internal || !/^\d{7,}$/.test(l.speaker) ? l.speaker : formatPhone(l.speaker);

/**
 * Send the transcript (and summary) by email: to yourself by default, or to
 * anyone else, up to five addresses separated by commas.
 */
function EmailTranscript({ id, title, compact, onClose }: { id: string; title?: string; compact: boolean; onClose: () => void }) {
  const { authUser } = useAuth();
  const toast = useToast();
  const mine = authUser?.email ?? "";
  const [to, setTo] = useState(mine);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const setOpen = (v: boolean) => { if (!v) onClose(); };
  const send = async () => {
    const list = to.split(/[,;\s]+/).map((t) => t.trim()).filter(Boolean);
    if (!list.length) { setError("Add at least one email address."); return; }
    setSending(true);
    setError("");
    const res = await fetch(`/api/calls/${id}/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: list, note, title }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    setSending(false);
    if (!res?.ok) { setError(body.error ?? "The email couldn't be sent."); return; }
    setOpen(false);
    toast.success(list.length === 1 && list[0].toLowerCase() === mine.toLowerCase() ? "Transcript sent to your inbox" : `Transcript sent to ${list.length === 1 ? list[0] : `${list.length} people`}`);
  };

  return (
    <div className={`${compact ? "mx-3" : "mx-5"} my-3 rounded-2xl border border-line bg-surface-2/70 p-3.5 space-y-3`}>
      <div className="flex items-center gap-2">
        <span className="w-7 h-7 rounded-full bg-brand-tint text-brand-strong flex items-center justify-center shrink-0"><Mail className="w-3.5 h-3.5" /></span>
        <p className="text-[13px] font-semibold text-fg">Email this transcript</p>
        <button type="button" onClick={() => setOpen(false)} className="btn btn-ghost btn-sm btn-icon ml-auto" aria-label="Close" data-tip="Close without sending"><X /></button>
      </div>
      <div className="space-y-1">
        <label className="field-label" htmlFor={`tx-to-${id}`}>Send to</label>
        <input
          id={`tx-to-${id}`}
          className="input"
          type="text"
          inputMode="email"
          autoComplete="email"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          placeholder="name@company.com"
          onKeyDown={(e) => { if (e.key === "Enter") void send(); }}
        />
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="text-[11px] text-fg-subtle">Separate several addresses with commas.</span>
          {mine && to.trim().toLowerCase() !== mine.toLowerCase() && (
            <button type="button" onClick={() => setTo(mine)} className="text-[11px] font-semibold text-brand-strong hover:underline" data-tip={`Send it to ${mine}`}>
              Just me
            </button>
          )}
        </div>
      </div>
      <div className="space-y-1">
        <label className="field-label" htmlFor={`tx-note-${id}`}>Note <span className="font-normal text-fg-subtle">(optional)</span></label>
        <textarea id={`tx-note-${id}`} className="input min-h-[64px] resize-y" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a message above the transcript" maxLength={1000} />
      </div>
      {error && <p className="text-xs text-ink-rose flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5" /> {error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setOpen(false)} className="btn btn-ghost btn-sm" data-tip="Close without sending">Cancel</button>
        <button type="button" onClick={() => void send()} disabled={sending} className="btn btn-primary btn-sm" data-tip="Send the transcript now">
          {sending ? <RefreshCw className="animate-spin" /> : <Send />} {sending ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}

/** Shown when the account doesn't have AI features: what they'd get, plainly. */
function EnableAi() {
  const perks = [
    { icon: FileText, text: "A short summary of every call" },
    { icon: Lightbulb, text: "Next steps, pulled out for you" },
    { icon: ListTodo, text: "Follow-up tasks filed automatically" },
  ];
  return (
    <div className="relative overflow-hidden rounded-2xl border border-line bg-surface p-4">
      <span aria-hidden className="pointer-events-none absolute -top-10 -right-10 w-32 h-32 rounded-full bg-brand/10 blur-2xl" />
      <div className="relative flex items-center gap-2.5">
        <span className="w-8 h-8 rounded-full bg-brand-tint text-brand-strong flex items-center justify-center shrink-0"><Wand2 className="w-4 h-4" /></span>
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-fg leading-tight">Enable AI features</p>
          <p className="text-[11px] text-fg-subtle">Call insights for your team</p>
        </div>
      </div>
      <ul className="relative mt-3 space-y-2">
        {perks.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-2 text-[13px] text-fg-muted">
            <Icon className="w-3.5 h-3.5 text-brand-strong shrink-0" /> {text}
          </li>
        ))}
      </ul>
      <p className="relative mt-3 pt-3 border-t border-line-soft text-xs text-fg-subtle leading-relaxed">
        Call summaries aren&apos;t turned on for your account. An administrator can turn them on in Settings, under AI features.
      </p>
    </div>
  );
}

/**
 * `flat`: drawn as part of the row it opens from (Activity), not as a card
 * of its own inside it.
 */
export default function CallDetailPanel({ id, compact = false, title, flat = false }: { id: string; compact?: boolean; title?: string; flat?: boolean }) {
  const [detail, setDetail] = useState<CallDetail | null>(null);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<CallSummary | null>(null);
  const [summaryState, setSummaryState] = useState<"idle" | "working" | "error">("idle");
  const [summaryError, setSummaryError] = useState("");
  const [showTranscript, setShowTranscript] = useState(!compact);
  const [emailing, setEmailing] = useState(false);
  const team = useTeam();
  const audioRef = useRef<AudioPlayerHandle | null>(null);

  useEffect(() => {
    let live = true;
    fetch(`/api/calls/${id}`)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) { setError(body.error ?? body.message ?? "Couldn't load this call."); return; }
        const d = body as CallDetail;
        setDetail(d);
        if (d.summary) { setSummary(d.summary); return; }
        if (!d.canSummarize) return;
        // Written once and kept on the server, so opening it again is free.
        setSummaryState("working");
        const res = await fetch(`/api/calls/${id}/summary`, { method: "POST" });
        const sb = await res.json().catch(() => ({}));
        if (!live) return;
        if (res.ok) { setSummary(sb as CallSummary); setSummaryState("idle"); }
        else { setSummaryError(sb.error ?? "Couldn't write the summary."); setSummaryState("error"); }
      })
      .catch(() => { if (live) setError("Couldn't load this call."); });
    return () => { live = false; };
  }, [id]);

  const seek = (sec: number) => audioRef.current?.seek(sec);

  if (error) {
    return <p className="text-xs text-fg-subtle flex items-center gap-1.5"><AlertCircle className="w-3.5 h-3.5" /> {error}</p>;
  }
  if (!detail) {
    return (
      <div className={`card p-4 space-y-3 ${compact ? "" : "max-w-5xl"}`}>
        <span className="block h-10 w-full rounded-xl bg-surface-3 animate-pulse" />
        <span className="block h-3 w-2/3 rounded bg-surface-3 animate-pulse" />
        <span className="block h-3 w-1/2 rounded bg-surface-3 animate-pulse" />
      </div>
    );
  }

  const tx = detail.transcript;
  const aiTask = (detail as CallDetail & { aiTask?: { status: string; title: string; assignee: string; reason: string } | null }).aiTask;
  const pending = Boolean(tx && tx.status && tx.status !== "finished");
  const lines = tx?.lines ?? [];
  // Our people with the faces they have across the portal. The other party
  // always gets the one neutral face (yellow, no skin tone), so a caller is
  // never shown as anyone in particular.
  // Matched by extension first (the phone system's spelling of a name can
  // differ from the portal's), so the portal name is shown too.
  const faces = new Map<string, string>();
  const portalNames = new Map<string, string>();
  for (const l of lines) {
    if (!l.internal || faces.has(l.speaker)) continue;
    const p = findPerson(team, { email: l.email, name: l.speaker });
    faces.set(l.speaker, avatarIdFor({ avatar: p?.avatar, gender: p?.gender, email: p?.email ?? l.email, name: l.speaker }));
    if (p?.name) portalNames.set(l.speaker, p.name);
  }
  const nameOf = (l: { speaker: string; internal: boolean }) => portalNames.get(l.speaker) ?? speakerName(l);
  // Everyone who spoke, in the order they first did.
  const speakers: Array<{ speaker: string; name: string; internal: boolean }> = [];
  for (const l of lines) {
    if (!speakers.some((x) => x.speaker === l.speaker)) speakers.push({ speaker: l.speaker, name: nameOf(l), internal: l.internal });
  }
  const audio = `/api/calls/${id}/recording`;
  const pad = compact ? "px-3 py-3" : "px-5 py-4";
  // The call's overall mood, as RingLogix scored it: whichever share is largest.
  const mood = tx?.sentiment
    ? ([["Mostly positive", tx.sentiment.positive, "badge-green"], ["Mostly neutral", tx.sentiment.neutral, "badge-neutral"], ["Mostly negative", tx.sentiment.negative, "badge-rose"]] as const)
        .reduce((best, m) => (m[1] > best[1] ? m : best))
    : null;

  const transcript = (
    <div className="min-w-0">
      <div className={`flex flex-wrap items-center gap-2 ${compact ? "px-3 py-2.5" : "px-5 min-h-14 py-2"} ${(lines.length && showTranscript) || !compact ? "border-b border-line" : ""}`}>
        <FileText className="w-4 h-4 text-fg-subtle shrink-0" />
        <h3 className="section-title">Transcript</h3>
        {lines.length > 0 && <span className="badge badge-neutral tabular-nums">{lines.length} {lines.length === 1 ? "line" : "lines"}</span>}
        {lines.length > 0 && (
          <div className="ml-auto flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setEmailing((v) => !v)}
              aria-expanded={emailing}
              className={`btn btn-sm rounded-full ${emailing ? "btn-brand" : "btn-secondary"}`}
              data-tip="Email the transcript and summary to yourself or someone else"
            >
              <Mail />
              {compact ? <span className="sr-only">Email transcript</span> : "Email"}
            </button>
            {showTranscript && (
              <button
                type="button"
                onClick={() => setShowTranscript(false)}
                className="btn btn-ghost btn-sm"
                aria-expanded
                data-tip="Collapse the transcript"
              >
                Hide
              </button>
            )}
          </div>
        )}
      </div>
      {emailing && lines.length > 0 && <EmailTranscript id={id} title={title} compact={compact} onClose={() => setEmailing(false)} />}
      {pending ? (
        <p className={`${pad} pt-0 text-[13px] text-fg-subtle flex items-center gap-1.5`}>
          <RefreshCw className="w-3.5 h-3.5 animate-spin" /> The phone system is still writing the transcript. Check back in a minute or two.
        </p>
      ) : lines.length === 0 ? (
        <p className={`${pad} pt-0 text-[13px] text-fg-subtle`}>
          {tx ? "No speech was picked up on this call." : "This call wasn't transcribed."}
        </p>
      ) : showTranscript ? (
        <ol className={`overflow-y-auto pb-4 ${compact ? "max-h-64" : "max-h-[32rem]"}`}>
          {lines.map((l, i) => {
            const name = nameOf(l);
            // A run of lines from one speaker shows the face and name once.
            const first = i === 0 || lines[i - 1].speaker !== l.speaker;
            return (
              <li
                key={i}
                className={`grid grid-cols-[2rem_minmax(0,1fr)_3rem] gap-x-3 ${compact ? "px-3" : "px-5"} ${first ? "pt-4" : "pt-1"}`}
              >
                {/* Face, once per run of lines from one speaker. */}
                <div className={first ? "row-span-2" : ""}>
                  {first && (l.internal
                    ? <PersonAvatar name={name} avatar={faces.get(l.speaker) ?? null} size="md" className="!bg-transparent" />
                    : (
                      <span data-tip={name} className="w-8 h-8 inline-flex items-center justify-center select-none">
                        {/* eslint-disable-next-line @next/next/no-img-element -- small local PNG */}
                        <img src="/avatars/caller.png?v=2" alt={name} className="w-full h-full object-contain" draggable={false} />
                      </span>
                    ))}
                </div>
                {first && (
                  <p className="flex items-center gap-2 min-w-0 h-5 text-[13px] font-semibold text-fg">
                    <span className="truncate">{name}</span>
                    <span className={`badge ${l.internal ? "badge-brand" : "badge-neutral"} !text-[10px] !py-0 shrink-0`}>{l.internal ? "Your team" : "Caller"}</span>
                  </p>
                )}
                {first && (
                  <button
                    type="button"
                    onClick={() => seek(l.at)}
                    disabled={!detail.recording}
                    className="justify-self-end h-5 rounded-md px-1.5 text-[11px] font-medium tabular-nums text-fg-subtle hover:text-brand-strong hover:bg-brand-tint disabled:hover:bg-transparent disabled:hover:text-fg-subtle transition-colors"
                    data-tip={detail.recording ? `Play from ${stamp(l.at)}` : "No recording to play"}
                    aria-label={`Play from ${stamp(l.at)}`}
                  >
                    {stamp(l.at)}
                  </button>
                )}
                <p className={`${first ? "" : "col-start-2"} text-sm text-fg leading-relaxed pt-0.5`}>{l.text}</p>
                {first ? (
                  <span />
                ) : (
                  <button
                    type="button"
                    onClick={() => seek(l.at)}
                    disabled={!detail.recording}
                    className="justify-self-end self-start mt-0.5 h-5 rounded-md px-1.5 text-[11px] font-medium tabular-nums text-fg-subtle hover:text-brand-strong hover:bg-brand-tint disabled:hover:bg-transparent disabled:hover:text-fg-subtle transition-colors"
                    data-tip={detail.recording ? `Play from ${stamp(l.at)}` : "No recording to play"}
                    aria-label={`Play from ${stamp(l.at)}`}
                  >
                    {stamp(l.at)}
                  </button>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        // Collapsed: who spoke, and the way back in.
        <div className={`flex flex-col items-center text-center ${compact ? "px-3 py-5" : "px-5 py-8"}`}>
          <div className="flex -space-x-3">
            {speakers.map((sp) => (
              <span key={sp.speaker} className="w-12 h-12 rounded-full bg-surface border-2 border-line ring-2 ring-surface flex items-center justify-center overflow-hidden" data-tip={sp.name}>
                {sp.internal
                  ? <PersonAvatar name={sp.name} avatar={faces.get(sp.speaker) ?? null} size="lg" className="!bg-transparent !w-10 !h-10" tip={false} />
                  // eslint-disable-next-line @next/next/no-img-element -- small local PNG
                  : <img src="/avatars/caller.png?v=2" alt={sp.name} className="w-10 h-10 object-contain" draggable={false} />}
              </span>
            ))}
          </div>
          <p className="mt-3 text-sm font-semibold text-fg max-w-full truncate">
            {speakers.map((sp) => sp.name).join(speakers.length === 2 ? " and " : ", ")}
          </p>
          <p className="text-[13px] text-fg-muted mt-0.5">
            {lines.length} {lines.length === 1 ? "line" : "lines"}
            {detail.recording ? ` · ${stamp(detail.recording.durationSec)} recording` : ""}
          </p>
          <button type="button" onClick={() => setShowTranscript(true)} className="btn btn-secondary btn-sm mt-4" data-tip="Read the whole conversation">
            Show transcript
          </button>
        </div>
      )}
    </div>
  );

  const aiOff = !summary && summaryState === "idle" && lines.length > 0 && !detail.canSummarize;
  const summaryBlock = (
    <div className={`${pad} space-y-4`}>
      <div>
        <p className={`flex items-center gap-1.5 text-xs font-medium text-ink-violet mb-2 ${aiOff ? "hidden" : ""}`}>
          <Sparkles className="w-3.5 h-3.5" /> Summary
          {summary?.source === "ringlogix" && <span className="font-normal text-fg-subtle">· from the phone system</span>}
        </p>
        {summary ? (
          <>
            <p className="text-sm leading-relaxed text-fg">{summary.summary}</p>
            {summary.nextSteps.length > 0 && (
              <>
                <p className="text-xs font-medium text-fg-subtle mt-3 mb-1.5">Next steps</p>
                <ul className="space-y-1.5">
                  {summary.nextSteps.map((s, i) => (
                    <li key={i} className="flex gap-2 text-[13px] text-fg leading-snug">
                      <span className="mt-[6px] w-1.5 h-1.5 rounded-full bg-ink-violet shrink-0" />
                      <span>{s}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </>
        ) : summaryState === "working" ? (
          <div className="space-y-2">
            <p className="text-[13px] text-fg-subtle flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" /> Writing a summary…</p>
            <span className="block h-3 w-full rounded bg-surface-3 animate-pulse" />
            <span className="block h-3 w-4/5 rounded bg-surface-3 animate-pulse" />
            <span className="block h-3 w-3/5 rounded bg-surface-3 animate-pulse" />
          </div>
        ) : summaryState === "error" ? (
          <p className="text-[13px] text-fg-subtle">{summaryError}</p>
        ) : lines.length === 0 ? (
          <p className="text-[13px] text-fg-subtle">Nothing to summarize without a transcript.</p>
        ) : (
          <EnableAi />
        )}
      </div>

      {aiTask?.status === "created" && (
        <Link href="/tasks" className="flex items-start gap-2.5 rounded-[12px] bg-tint-blue px-3.5 py-2.5 hover:opacity-90 transition-opacity">
          <ListTodo className="w-4 h-4 text-ink-blue mt-0.5 shrink-0" />
          <span className="min-w-0">
            <span className="block text-[13px] font-medium text-fg">Task created: {aiTask.title}</span>
            <span className="block text-xs text-fg-muted">Assigned to {aiTask.assignee || "nobody yet (no one is set up on that extension)"} · open Tasks</span>
          </span>
        </Link>
      )}
      {aiTask?.status === "none" && (
        <p className="flex items-start gap-2 text-xs text-fg-subtle">
          <CircleCheck className="w-3.5 h-3.5 mt-px shrink-0" /> No follow-up needed{aiTask.reason ? `: ${aiTask.reason}` : "."}
        </p>
      )}

      {(mood || (tx?.topics.length ?? 0) > 0) && (
        <div>
          <p className="text-xs font-medium text-fg-subtle mb-1.5">About this call</p>
          <div className="flex flex-wrap gap-1.5">
            {mood && <span className={`badge ${mood[2]}`}>{mood[0]}</span>}
            {tx?.topics.map((t) => <span key={t} className="badge badge-neutral">{t}</span>)}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <section className={flat ? "rounded-2xl border border-line bg-surface overflow-hidden" : `card overflow-hidden ${compact ? "" : "max-w-5xl"}`}>
      {/* Recording */}
      <div className={`${flat ? "px-5 py-3" : pad} border-b border-line`}>
        {detail.recording ? (
          <AudioPlayer ref={audioRef} src={audio} durationHint={detail.recording.durationSec} download={!compact} compact={compact} bare={flat} />
        ) : (
          <p className="text-[13px] text-fg-muted">No recording of this call.</p>
        )}
      </div>

      {compact ? (
        <>
          {summaryBlock}
          <div className="border-t border-line">{transcript}</div>
        </>
      ) : (
        // The transcript on the left, Claude's summary beside it; stacked on
        // narrow screens.
        <div className="grid lg:grid-cols-[minmax(0,1fr)_21rem]">
          <div className="min-w-0 lg:border-r border-line">{transcript}</div>
          <aside className="border-t lg:border-t-0 border-line">
            <div className="lg:sticky lg:top-0">
              {/* Same height as the transcript's header, so the lines meet. */}
              <div className="flex items-center gap-2 px-5 min-h-14 py-2 border-b border-line">
                <Sparkles className="w-4 h-4 text-fg-subtle shrink-0" />
                <h3 className="section-title">Call insights</h3>
              </div>
              {summaryBlock}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
}
