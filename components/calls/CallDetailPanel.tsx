"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Sparkles, FileText, RefreshCw, AlertCircle, ChevronDown, ListTodo, CircleCheck } from "lucide-react";
import AudioPlayer, { type AudioPlayerHandle } from "@/components/ui/AudioPlayer";
import type { CallDetail, CallSummary } from "@/lib/call-intel";
import { formatPhone } from "@/lib/utils";

/**
 * A call's recording, AI summary and transcript, opened from the Inbox or
 * the phone's Recents. The summary is asked for once the details arrive;
 * the server writes it once per call and keeps it.
 */

const stamp = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

export default function CallDetailPanel({ id, compact = false }: { id: string; compact?: boolean }) {
  const [detail, setDetail] = useState<CallDetail | null>(null);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<CallSummary | null>(null);
  const [summaryState, setSummaryState] = useState<"idle" | "working" | "error">("idle");
  const [summaryError, setSummaryError] = useState("");
  const [showTranscript, setShowTranscript] = useState(!compact);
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
  const audio = `/api/calls/${id}/recording`;
  const pad = compact ? "px-3 py-3" : "px-5 py-4";
  // The call's overall mood, as RingLogix scored it: whichever share is largest.
  const mood = tx?.sentiment
    ? ([["Mostly positive", tx.sentiment.positive, "badge-green"], ["Mostly neutral", tx.sentiment.neutral, "badge-neutral"], ["Mostly negative", tx.sentiment.negative, "badge-rose"]] as const)
        .reduce((best, m) => (m[1] > best[1] ? m : best))
    : null;

  const transcript = (
    <div className="min-w-0">
      <div className={`flex items-center gap-2 ${compact ? "px-3 py-2.5" : "px-5 py-3"} ${lines.length && showTranscript ? "border-b border-line" : ""}`}>
        <FileText className="w-4 h-4 text-fg-subtle shrink-0" />
        <h3 className="section-title">Transcript</h3>
        {lines.length > 0 && <span className="badge badge-neutral tabular-nums">{lines.length} {lines.length === 1 ? "line" : "lines"}</span>}
        {lines.length > 0 && (
          <button type="button" onClick={() => setShowTranscript((v) => !v)} className="btn btn-ghost btn-sm ml-auto">
            {showTranscript ? "Hide" : "Show"}
            <ChevronDown className={`transition-transform ${showTranscript ? "rotate-180" : ""}`} />
          </button>
        )}
      </div>
      {pending ? (
        <p className={`${pad} pt-0 text-[13px] text-fg-subtle flex items-center gap-1.5`}>
          <RefreshCw className="w-3.5 h-3.5 animate-spin" /> RingLogix is still writing the transcript. Check back in a minute or two.
        </p>
      ) : lines.length === 0 ? (
        <p className={`${pad} pt-0 text-[13px] text-fg-subtle`}>
          {tx ? "No speech was picked up on this call." : "This call wasn't transcribed."}
        </p>
      ) : showTranscript ? (
        <ol className={`divide-y divide-line-soft overflow-y-auto ${compact ? "max-h-64" : "max-h-[32rem]"}`}>
          {lines.map((l, i) => (
            <li key={i} className={`flex gap-3 ${compact ? "px-3 py-2" : "px-5 py-2.5"} hover:bg-surface-2 transition-colors`}>
              <button
                type="button"
                onClick={() => seek(l.at)}
                disabled={!detail.recording}
                className="shrink-0 w-10 pt-0.5 text-left text-xs tabular-nums text-fg-subtle hover:text-brand disabled:hover:text-fg-subtle"
                title="Play from here"
              >
                {stamp(l.at)}
              </button>
              <div className="min-w-0 flex-1">
                <p className={`text-[13px] font-semibold leading-5 ${l.internal ? "text-brand" : "text-fg"}`}>
                  {l.internal || !/^\d{7,}$/.test(l.speaker) ? l.speaker : formatPhone(l.speaker)}
                  {!l.internal && <span className="font-normal text-fg-subtle"> · other party</span>}
                </p>
                <p className="text-sm text-fg leading-relaxed">{l.text}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );

  const summaryBlock = (
    <div className={`${pad} space-y-4`}>
      <div>
        <p className="flex items-center gap-1.5 text-xs font-medium text-ink-violet mb-2">
          <Sparkles className="w-3.5 h-3.5" /> Summary
          {summary?.source === "ringlogix" && <span className="font-normal text-fg-subtle">· from RingLogix</span>}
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
          <p className="text-[13px] text-fg-subtle">Call summaries aren&apos;t switched on yet. An administrator adds the Claude key (ANTHROPIC_API_KEY) to turn them on.</p>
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
    <section className={`card overflow-hidden ${compact ? "" : "max-w-5xl"}`}>
      {/* Recording */}
      <div className={`${pad} border-b border-line`}>
        {detail.recording ? (
          <AudioPlayer ref={audioRef} src={audio} durationHint={detail.recording.durationSec} download={!compact} compact={compact} />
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
        <div className="grid lg:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 lg:border-r border-line">{transcript}</div>
          <aside className="border-t lg:border-t-0 border-line bg-surface-2/60">
            <div className="lg:sticky lg:top-0">{summaryBlock}</div>
          </aside>
        </div>
      )}
    </section>
  );
}
