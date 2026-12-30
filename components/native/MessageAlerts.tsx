"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { MessageSquare, Reply, X } from "lucide-react";
import { isDesktopApp } from "@/lib/desktop-app";
import { isNativeApp } from "@/lib/native-app";
import { textAlertsOn } from "@/lib/call-alerts";
import { colourFor, initialsFor } from "@/components/messages/Avatar";

/** Texts are read from the cached mailbox (5 s), so this is cheap. */
const POLL_MS = 15_000;
/** How long a card stays up unless the pointer is on it. */
const SHOW_MS = 12_000;
const MAX_CARDS = 3;

interface TextAlert { id: string; kind: string; title: string; body: string; url: string; at: number }
type Card = TextAlert & { shownAt: number };

function ago(at: number, now: number) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/**
 * New texts while you're elsewhere in the portal: a small card in the top
 * right corner (Reply opens the conversation), and a browser alert while the
 * portal is in another tab or window. Under the Messages access rules (the
 * server only reports conversations the person may see), switched in
 * Settings → Notifications. The desktop app already raises its own alert for
 * texts (DesktopBridge), so there it shows the card only.
 */
export default function MessageAlerts({ email }: { email: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const [cards, setCards] = useState<Card[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const hovering = useRef(false);
  const where = useRef(pathname);
  useEffect(() => { where.current = pathname; }, [pathname]);

  useEffect(() => {
    if (!email) return;
    let alive = true;
    let since = 0; // set from the server's clock on the first check: no backlog on sign-in
    const seen = new Set<string>();
    const check = async () => {
      try {
        const res = await fetch(`/api/desktop/alerts?only=texts${since ? `&since=${since}` : ""}`, { cache: "no-store" });
        if (!res.ok || !alive) return;
        const data = (await res.json()) as { now?: number; alerts?: TextAlert[] };
        const first = since === 0;
        since = data.now ?? Date.now();
        if (first) { for (const a of data.alerts ?? []) seen.add(a.id); return; }
        if (!textAlertsOn(email)) return;
        const open = new URLSearchParams(window.location.search).get("session");
        const fresh = (data.alerts ?? []).filter((a) => {
          if (a.kind !== "text" || seen.has(a.id)) return false;
          seen.add(a.id);
          // Already looking at that conversation.
          const session = new URL(a.url, window.location.origin).searchParams.get("session");
          return !(where.current?.startsWith("/messages") && session && session === open && !document.hidden);
        });
        if (!fresh.length) return;
        const t = Date.now();
        setCards((c) => [...fresh.reverse().map((a) => ({ ...a, shownAt: t })), ...c].slice(0, MAX_CARDS));
        setNow(t);

        const away = document.hidden || !document.hasFocus();
        const canWeb = typeof Notification !== "undefined" && Notification.permission === "granted";
        if (away && canWeb && !isDesktopApp() && !isNativeApp()) {
          for (const a of fresh) {
            const note = new Notification(a.title, { body: a.body, tag: a.id });
            note.onclick = () => { window.focus(); router.push(a.url); note.close(); };
          }
        }
      } catch {
        // A missed check just waits for the next one.
      }
    };
    void check();
    const poll = setInterval(check, POLL_MS);
    return () => { alive = false; clearInterval(poll); };
  }, [email, router]);

  // Cards leave by themselves, unless the pointer is on them.
  useEffect(() => {
    if (!cards.length) return;
    const t = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (hovering.current) return;
      setCards((c) => c.filter((x) => n - x.shownAt < SHOW_MS));
    }, 1000);
    return () => clearInterval(t);
  }, [cards.length]);

  if (!email || !cards.length) return null;
  const close = (id: string) => setCards((c) => c.filter((x) => x.id !== id));

  return (
    <div
      className="safe-top fixed right-5 top-[4.5rem] z-[240] flex w-[min(22rem,calc(100vw-2.5rem))] flex-col gap-2"
      role="region"
      aria-label="New texts"
      aria-live="polite"
      onMouseEnter={() => { hovering.current = true; }}
      onMouseLeave={() => {
        hovering.current = false;
        // A fresh full stay once the pointer leaves.
        const t = Date.now();
        setCards((c) => c.map((x) => ({ ...x, shownAt: t })));
      }}
    >
      {cards.map((a) => (
        <div key={a.id} className="animate-in fade-in slide-in-from-right-4 overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
          <div className="flex items-center gap-1.5 px-3.5 pt-2.5 text-[11px] font-semibold uppercase tracking-wider text-brand-strong">
            <MessageSquare className="w-3.5 h-3.5" /> New text
            <span className="ml-auto font-normal normal-case tracking-normal text-fg-subtle">{ago(a.at, now)}</span>
            <button className="btn btn-ghost btn-icon btn-sm -mr-1.5" onClick={() => close(a.id)} data-tip="Dismiss" aria-label="Dismiss"><X className="w-3.5 h-3.5" /></button>
          </div>
          <div className="flex items-start gap-3 px-3.5 pb-3 pt-1.5">
            <span className={`grid w-9 h-9 shrink-0 place-items-center rounded-full text-[12px] font-semibold ${colourFor(a.title)}`}>{initialsFor(a.title)}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13.5px] font-semibold text-fg">{a.title}</p>
              <p className="line-clamp-2 text-[13px] text-fg-muted">{a.body}</p>
              <div className="mt-2 flex gap-1.5">
                <button className="btn btn-primary btn-sm" onClick={() => { close(a.id); router.push(a.url); }}><Reply className="w-3.5 h-3.5" /> Reply</button>
                <button className="btn btn-ghost btn-sm" onClick={() => close(a.id)}>Dismiss</button>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
