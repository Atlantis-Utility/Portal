"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Video, X, ExternalLink } from "lucide-react";
import { meetingWhen, useUpcomingMeetings, type UpcomingMeeting } from "@/lib/use-upcoming-meetings";

/**
 * A reminder 10 minutes before each Outlook meeting, anywhere in the portal:
 * a card in the corner with Join, plus a desktop notification when the
 * browser already allows them. Each meeting reminds once per browser.
 */
const LEAD_MS = 10 * 60 * 1000;
const seenKey = (m: UpcomingMeeting) => `meet-reminded:${m.id}:${m.start.getTime()}`;

export default function MeetingReminders() {
  const { meetings } = useUpcomingMeetings();
  const [now, setNow] = useState(() => Date.now());
  const [dismissed, setDismissed] = useState<string[]>([]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20000);
    return () => clearInterval(t);
  }, []);

  const due = meetings.filter((m) => m.start.getTime() - now <= LEAD_MS && m.start.getTime() - now > -5 * 60 * 1000 && !dismissed.includes(seenKey(m)));
  const show = due.filter((m) => {
    try { return localStorage.getItem(seenKey(m)) !== "closed"; } catch { return true; }
  })[0];

  // One desktop notification per meeting, only if the browser already allows it.
  useEffect(() => {
    if (!show) return;
    const k = seenKey(show);
    try {
      if (localStorage.getItem(`${k}:notified`)) return;
      localStorage.setItem(`${k}:notified`, "1");
    } catch { return; }
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      const n = new Notification(show.title, { body: `${meetingWhen(show)}${show.location ? ` · ${show.location}` : ""}`, tag: k });
      n.onclick = () => { window.focus(); if (show.joinUrl) window.open(show.joinUrl, "_blank", "noopener"); n.close(); };
    }
  }, [show]);

  if (!show) return null;
  const close = () => {
    const k = seenKey(show);
    try { localStorage.setItem(k, "closed"); } catch {}
    setDismissed((d) => [...d, k]);
  };

  return (
    <div role="status" className="safe-bottom fixed z-[60] bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:bottom-5 sm:w-[22rem] card shadow-xl p-4 animate-in fade-in slide-in-from-bottom-2">
      <div className="flex items-start gap-3">
        <span className="w-9 h-9 rounded-full grid place-items-center bg-tint-amber text-ink-amber shrink-0"><CalendarDays className="w-4 h-4" /></span>
        <div className="flex-1 min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-amber">Meeting {meetingWhen(show, now).toLowerCase()}</p>
          <p className="text-sm font-semibold text-fg leading-snug break-words">{show.title}</p>
          <p className="text-xs text-fg-subtle mt-0.5">
            {show.start.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} – {show.end.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
            {show.location ? ` · ${show.location}` : ""}
          </p>
          <div className="flex flex-wrap gap-2 mt-3">
            {show.joinUrl && <a href={show.joinUrl} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm" onClick={close}><Video /> Join</a>}
            {show.link && <a href={show.link} target="_blank" rel="noreferrer" className="btn btn-secondary btn-sm"><ExternalLink /> Open in Outlook</a>}
            {typeof Notification !== "undefined" && Notification.permission === "default" && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => Notification.requestPermission()}>Desktop alerts</button>
            )}
          </div>
        </div>
        <button type="button" onClick={close} className="btn btn-ghost btn-icon btn-sm -mr-1 -mt-1" aria-label="Dismiss" data-tip="Dismiss"><X /></button>
      </div>
    </div>
  );
}
