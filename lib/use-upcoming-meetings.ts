"use client";

import { useEffect, useState } from "react";
import type { OutlookEvent } from "@/components/tasks/OutlookEventDetailDrawer";
import { outlookInstant } from "@/lib/outlook-time";

/**
 * The signed-in person's Outlook meetings from now to the end of tomorrow,
 * for the dashboard's "Next meeting" and the reminder before each one.
 * Reads the same route as the Calendar page, every 5 minutes; nothing when
 * Outlook isn't connected. Cancelled and all-day items are left out.
 */
export interface UpcomingMeeting {
  id: string;
  title: string;
  start: Date;
  end: Date;
  joinUrl: string | null;
  link: string | null;
  location: string | null;
}

const REFRESH_MS = 5 * 60 * 1000;

export function useUpcomingMeetings(enabled = true): { connected: boolean; meetings: UpcomingMeeting[] } {
  const [state, setState] = useState<{ connected: boolean; meetings: UpcomingMeeting[] }>({ connected: false, meetings: [] });

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    async function load() {
      if (!document.cookie.includes("outlook_connected=1")) {
        if (!cancelled) setState({ connected: false, meetings: [] });
        return;
      }
      const from = new Date(Date.now() - 60 * 60 * 1000);
      const to = new Date();
      to.setDate(to.getDate() + 1);
      to.setHours(23, 59, 59, 999);
      try {
        const res = await fetch(`/api/outlook-calendar/events?timeMin=${encodeURIComponent(from.toISOString())}&timeMax=${encodeURIComponent(to.toISOString())}`);
        if (res.status === 401) { if (!cancelled) setState({ connected: false, meetings: [] }); return; }
        if (!res.ok) return;
        const data = (await res.json()) as { events?: OutlookEvent[] };
        const now = Date.now();
        const meetings = (data.events ?? [])
          .filter((e) => !e.isAllDay && !/^canceled:|^cancelled:/i.test(e.title ?? ""))
          .map((e) => ({ id: e.id, title: e.title || "Meeting", start: outlookInstant(e.start), end: outlookInstant(e.end), joinUrl: e.onlineJoinUrl ?? null, link: e.htmlLink ?? null, location: e.location ?? null }))
          .filter((m) => !isNaN(m.start.getTime()) && m.end.getTime() > now)
          .sort((a, b) => a.start.getTime() - b.start.getTime());
        if (!cancelled) setState({ connected: true, meetings });
      } catch {
        // Offline or Microsoft slow: keep what we had.
      }
    }
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => { cancelled = true; clearInterval(t); };
  }, [enabled]);

  return state;
}

/** "in 12 min", "now", "at 3:30 PM", "tomorrow at 9:00 AM". */
export function meetingWhen(m: UpcomingMeeting, now = Date.now()): string {
  const mins = Math.round((m.start.getTime() - now) / 60000);
  if (mins <= 0) return m.end.getTime() > now ? "Happening now" : "Ended";
  if (mins < 60) return `In ${mins} min`;
  const t = m.start.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date(now);
  return m.start.toDateString() === today.toDateString() ? `Today at ${t}` : `Tomorrow at ${t}`;
}
