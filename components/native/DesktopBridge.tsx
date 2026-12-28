"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { desktop } from "@/lib/desktop-app";
import { setUnreadMessages, useUnreadMessages } from "@/lib/unread-messages";
import { usePhone } from "@/components/phone/PhoneProvider";

const POLL_MS = 30_000;
/** How far back each check looks; the ids already shown keep repeats out. */
const WINDOW_MS = 15 * 60_000;
const SEEN_KEY = "desktop.seenAlerts";

interface Alert { id: string; kind: string; title: string; body: string; url: string; at: number }

function loadSeen(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]") as string[]); } catch { return new Set(); }
}
function saveSeen(seen: Set<string>) {
  try { localStorage.setItem(SEEN_KEY, JSON.stringify([...seen].slice(-300))); } catch { /* private mode */ }
}

/**
 * Only inside the desktop app (desktop/): notifications for new texts,
 * voicemails and missed calls (also while the window is hidden in the tray),
 * the unread count on the dock or taskbar icon, and the app's commands:
 * tel:/sms: links and notification clicks.
 */
export default function DesktopBridge({ signedIn }: { signedIn: boolean }) {
  const router = useRouter();
  const phone = usePhone();
  const unread = useUnreadMessages();
  const phoneRef = useRef(phone);
  useEffect(() => { phoneRef.current = phone; }, [phone]);

  useEffect(() => {
    desktop()?.setBadge(signedIn ? unread : 0);
  }, [signedIn, unread]);

  useEffect(() => {
    const app = desktop();
    if (!app) return;
    return app.onCommand((c) => {
      if (c.type === "navigate") router.push(c.path);
      else if (c.type === "text") router.push(`/messages?to=${encodeURIComponent(c.number)}`);
      else if (c.type === "dial") {
        if (phoneRef.current) phoneRef.current.dial(c.number);
        else router.push(`/messages?to=${encodeURIComponent(c.number)}`);
      }
    });
  }, [router]);

  useEffect(() => {
    const app = desktop();
    if (!app || !signedIn) return;
    let alive = true;
    let first = true;
    const seen = loadSeen();
    const check = async () => {
      try {
        const res = await fetch(`/api/desktop/alerts?since=${Date.now() - WINDOW_MS}`, { cache: "no-store" });
        if (!res.ok || !alive) return;
        const data = (await res.json()) as { unread: number | null; alerts: Alert[] };
        if (typeof data.unread === "number") setUnreadMessages(data.unread);
        for (const a of data.alerts ?? []) {
          if (seen.has(a.id)) continue;
          seen.add(a.id);
          // The first check after opening only learns what's already there.
          if (!first) app.notify({ title: a.title, body: a.body, url: a.url, tag: a.id });
        }
        first = false;
        saveSeen(seen);
      } catch {
        // A missed check just waits for the next one.
      }
    };
    void check();
    const timer = setInterval(check, POLL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [signedIn]);

  return null;
}
