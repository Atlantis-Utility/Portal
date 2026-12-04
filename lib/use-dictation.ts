"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Talk instead of type: the browser's own speech recognition (Chrome, Edge,
 * Safari) turns what's said into text, live, into a text box. It sends text,
 * never a recording. Chrome and Edge do the recognising on their makers'
 * servers; Firefox has none, so there `supported` is false and no mic shows.
 */

interface Recognition {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type RecognitionCtor = new () => Recognition;

function ctor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noSubscribe = () => () => {};

export function useDictation({ value, onChange, onError }: {
  /** The text box's current text: what's said is added after it. */
  value: string;
  onChange: (text: string) => void;
  onError?: (message: string) => void;
}) {
  // Known only in the browser; the server render says no, then it settles.
  const supported = useSyncExternalStore(noSubscribe, () => Boolean(ctor()), () => false);
  const [listening, setListening] = useState(false);
  const rec = useRef<Recognition | null>(null);

  const stop = useCallback(() => { rec.current?.stop(); }, []);
  /** Stops at once, dropping anything still being recognised (on send, so a late word can't refill the box). */
  const cancel = useCallback(() => {
    const r = rec.current;
    if (!r) return;
    r.onresult = null;
    r.abort();
  }, []);

  const start = useCallback(() => {
    const Ctor = ctor();
    if (!Ctor || rec.current) return;
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language || "en-US";
    // What was typed before stays; speech goes after it.
    const base = value.trimEnd();
    const lead = base ? `${base} ` : "";
    let finals = "";
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const piece = e.results[i][0].transcript;
        if (e.results[i].isFinal) finals += piece;
        else interim += piece;
      }
      const said = (finals + interim).replace(/\s+/g, " ").trim();
      // The first word of a fresh message gets a capital, as a keyboard would.
      onChange(lead + (base ? said : said.charAt(0).toUpperCase() + said.slice(1)));
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      onError?.(e.error === "not-allowed" || e.error === "service-not-allowed"
        ? "The microphone is blocked. Allow it for this site in the browser's address bar."
        : e.error === "audio-capture" ? "No microphone was found."
        : e.error === "network" ? "Voice typing needs an internet connection."
        : `Voice typing stopped (${e.error}).`);
    };
    r.onend = () => { rec.current = null; setListening(false); };
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      rec.current = null;
    }
  }, [value, onChange, onError]);

  // Leaving the conversation stops listening.
  useEffect(() => () => rec.current?.abort(), []);

  return { supported, listening, start, stop, cancel, toggle: listening ? stop : start };
}
