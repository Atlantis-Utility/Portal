"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Play, Pause, Download, RefreshCw, ChevronDown, Check } from "lucide-react";

/**
 * A compact audio player in the app's own style, for voicemail and call
 * recordings: play/pause, a scrub bar, the time, a speed toggle and
 * download. Loads nothing until played (recordings stream through our
 * server). `seek(seconds)` lets a transcript jump the recording.
 */

export interface AudioPlayerHandle {
  seek: (seconds: number) => void;
}

const fmt = (s: number) => {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};
const SPEEDS = [0.75, 1, 1.25, 1.5, 2];
const speedLabel = (s: number) => `${s}×`;

const AudioPlayer = forwardRef<AudioPlayerHandle, {
  src: string;
  /** Known length, shown before the file has loaded. */
  durationHint?: number;
  download?: boolean;
  autoPlay?: boolean;
  compact?: boolean;
  /** No box of its own: for a player that's part of something else. */
  bare?: boolean;
}>(function AudioPlayer({ src, durationHint = 0, download = true, autoPlay = false, compact = false, bare = false }, ref) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(durationHint);
  const [speed, setSpeed] = useState(1);
  const [speedOpen, setSpeedOpen] = useState(false);
  const speedBox = useRef<HTMLDivElement | null>(null);

  useImperativeHandle(ref, () => ({
    seek: (s: number) => {
      const a = audio.current;
      if (!a) return;
      a.currentTime = s;
      void a.play().catch(() => {});
    },
  }));

  useEffect(() => {
    const a = audio.current;
    if (!a) return;
    const on = (type: string, fn: () => void) => { a.addEventListener(type, fn); return () => a.removeEventListener(type, fn); };
    const offs = [
      on("play", () => setPlaying(true)),
      on("pause", () => setPlaying(false)),
      on("ended", () => setPlaying(false)),
      on("waiting", () => setLoading(true)),
      on("playing", () => setLoading(false)),
      on("canplay", () => setLoading(false)),
      on("timeupdate", () => setTime(a.currentTime)),
      on("loadedmetadata", () => { if (Number.isFinite(a.duration) && a.duration > 0) setDuration(a.duration); }),
    ];
    if (autoPlay) void a.play().catch(() => {});
    return () => offs.forEach((off) => off());
  }, [autoPlay]);

  const toggle = () => {
    const a = audio.current;
    if (!a) return;
    if (a.paused) { setLoading(a.readyState < 3); void a.play().catch(() => setLoading(false)); } else a.pause();
  };
  const pickSpeed = (next: number) => {
    setSpeed(next);
    setSpeedOpen(false);
    if (audio.current) audio.current.playbackRate = next;
  };

  // Close the speed menu on a click elsewhere or Escape.
  useEffect(() => {
    if (!speedOpen) return;
    const away = (e: MouseEvent) => { if (!speedBox.current?.contains(e.target as Node)) setSpeedOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setSpeedOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [speedOpen]);
  const pct = duration > 0 ? Math.min(100, (time / duration) * 100) : 0;

  return (
    <div className={`flex items-center gap-3 w-full ${bare ? "" : `rounded-2xl border border-line bg-surface ${compact ? "px-2 py-1.5" : "px-2.5 py-2"}`}`}>
      <audio ref={audio} src={src} preload="none" />
      <button
        type="button"
        onClick={toggle}
        aria-label={playing ? "Pause" : "Play"}
        data-tip={playing ? "Pause" : loading ? "Loading…" : "Play recording"}
        className={`${compact ? "w-8 h-8" : "w-9 h-9"} rounded-full bg-brand text-white flex items-center justify-center shrink-0 hover:bg-brand-hover active:scale-95 transition`}
      >
        {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : playing ? <Pause className="w-4 h-4" fill="currentColor" /> : <Play className="w-4 h-4 translate-x-px" fill="currentColor" />}
      </button>
      <span className="text-[11px] tabular-nums text-fg-muted w-9 text-right shrink-0">{fmt(time)}</span>
      <div className="relative flex-1 h-5 flex items-center group" data-tip="Drag to jump to any point">
        <div className="absolute inset-x-0 h-1.5 rounded-full bg-line overflow-hidden">
          <div className="h-full bg-brand rounded-full" style={{ width: `${pct}%` }} />
        </div>
        <input
          type="range"
          min={0}
          max={duration || 0}
          step={0.1}
          value={Math.min(time, duration || 0)}
          onChange={(e) => {
            const v = Number(e.target.value);
            setTime(v);
            if (audio.current) audio.current.currentTime = v;
          }}
          aria-label="Seek"
          className="absolute inset-0 w-full opacity-0 cursor-pointer"
          disabled={!duration}
        />
      </div>
      <span className="text-[11px] tabular-nums text-fg-subtle w-9 shrink-0">{fmt(duration)}</span>
      <div ref={speedBox} className="relative shrink-0">
        <button
          type="button"
          onClick={() => setSpeedOpen((v) => !v)}
          aria-haspopup="menu"
          aria-expanded={speedOpen}
          aria-label={`Playback speed, ${speedLabel(speed)}`}
          data-tip={speedOpen ? undefined : "Playback speed"}
          className={`inline-flex items-center gap-1 h-8 rounded-full border px-2.5 text-xs font-semibold tabular-nums transition-colors ${
            speed !== 1 ? "border-brand/40 bg-brand-tint text-brand-strong" : "border-line bg-surface text-fg-muted hover:text-fg hover:border-line-strong"
          }`}
        >
          {speedLabel(speed)}
          <ChevronDown className={`w-3 h-3 transition-transform ${speedOpen ? "rotate-180" : ""}`} />
        </button>
        {speedOpen && (
          <div role="menu" className="absolute right-0 top-full mt-2 z-30 w-36 rounded-xl border border-line bg-surface shadow-lg p-1">
            <p className="px-2.5 pt-1.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-fg-subtle">Playback speed</p>
            {SPEEDS.map((s) => (
              <button
                key={s}
                type="button"
                role="menuitemradio"
                aria-checked={s === speed}
                onClick={() => pickSpeed(s)}
                className={`w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] tabular-nums transition-colors ${
                  s === speed ? "bg-brand-tint text-brand-strong font-semibold" : "text-fg hover:bg-surface-2"
                }`}
              >
                {s === 1 ? "Normal" : speedLabel(s)}
                {s === speed && <Check className="w-3.5 h-3.5" />}
              </button>
            ))}
          </div>
        )}
      </div>
      {download && (
        <a
          href={src}
          download
          className="btn btn-secondary btn-sm shrink-0 rounded-full"
          data-tip="Save the recording to this computer"
        >
          <Download />
          {!compact && <span>Download</span>}
          {compact && <span className="sr-only">Download</span>}
        </a>
      )}
    </div>
  );
});

export default AudioPlayer;
