"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, BellOff, CheckCheck, ArrowRight } from "lucide-react";
import { lookOf, markSeen, timeAgo, useLatestNotifications, useSeenAt } from "@/lib/use-portal-notifications";

/**
 * The bell: the newest portal notifications in a panel, a count of the ones
 * this person hasn't seen, and a way to the full list. Administrators only
 * (the feed is theirs); Atlantis staff see every account's.
 */
export default function NotificationBell({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  const feed = useLatestNotifications(true);
  const seenAt = useSeenAt(email);
  const events = feed?.events ?? [];
  const unread = events.filter((e) => Date.parse(e.at) > seenAt).length;
  const accountName = new Map((feed?.accounts ?? []).map((a) => [a.id, a.name]));

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc); };
  }, [open]);

  const toggle = () => {
    // Opening the panel is what "seen" means; the dots stay for this look.
    setOpen((v) => !v);
  };
  const close = () => { setOpen(false); markSeen(email); };

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => { if (open) close(); else toggle(); }}
        className={`relative btn btn-ghost btn-icon ${open ? "bg-surface-2" : ""}`}
        aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}
        aria-expanded={open}
        data-tip={open ? undefined : "Notifications"}
      >
        <Bell className="w-4 h-4" />
        {unread > 0 && (
          <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-brand text-white text-[9px] font-bold flex items-center justify-center leading-none ring-2 ring-surface">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full mt-2 z-50 w-[min(24rem,calc(100vw-1.5rem))] rounded-2xl border border-line bg-surface shadow-xl overflow-hidden">
          <div className="flex items-center gap-2 px-4 py-3 border-b border-line">
            <p className="font-display text-[15px] font-bold text-fg">Notifications</p>
            {unread > 0 && <span className="badge badge-brand tabular-nums">{unread} new</span>}
            {unread > 0 && (
              <button type="button" onClick={() => markSeen(email)} className="btn btn-ghost btn-sm ml-auto" data-tip="Mark everything here as read">
                <CheckCheck /> Mark all read
              </button>
            )}
          </div>

          {feed?.missingTable ? (
            <p className="px-4 py-8 text-center text-[13px] text-fg-subtle">Notifications aren&apos;t set up yet.</p>
          ) : !feed ? (
            <div className="p-4 space-y-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="flex gap-3">
                  <span className="w-8 h-8 rounded-full bg-surface-3 animate-pulse shrink-0" />
                  <span className="flex-1 space-y-1.5 pt-1">
                    <span className="block h-3 w-3/4 rounded bg-surface-3 animate-pulse" />
                    <span className="block h-2.5 w-1/2 rounded bg-surface-3 animate-pulse" />
                  </span>
                </div>
              ))}
            </div>
          ) : events.length === 0 ? (
            <div className="px-4 py-10 text-center">
              <span className="mx-auto mb-2 w-10 h-10 rounded-full bg-surface-2 text-fg-subtle flex items-center justify-center"><BellOff className="w-4 h-4" /></span>
              <p className="text-[13px] font-semibold text-fg">You&apos;re all caught up</p>
              <p className="text-xs text-fg-subtle mt-0.5">Changes to users, access and settings show up here.</p>
            </div>
          ) : (
            <ul className="max-h-[26rem] overflow-y-auto divide-y divide-line-soft">
              {events.map((e) => {
                const { icon: Icon, tint } = lookOf(e.kind);
                const fresh = Date.parse(e.at) > seenAt;
                const body = (
                  <>
                    <span className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${tint}`}><Icon className="w-4 h-4" /></span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[13px] leading-snug ${fresh ? "font-semibold text-fg" : "text-fg"}`}>{e.title}</span>
                      <span className="block text-xs text-fg-subtle truncate mt-0.5">
                        {feed.staff && accountName.get(e.accountId) ? `${accountName.get(e.accountId)} · ` : ""}
                        {e.actorName || e.actorEmail ? `by ${e.actorName || e.actorEmail} · ` : ""}
                        {timeAgo(e.at)}
                      </span>
                    </span>
                    {fresh && <span className="mt-1.5 w-2 h-2 rounded-full bg-brand shrink-0" aria-label="New" />}
                  </>
                );
                return (
                  <li key={e.id}>
                    {e.href ? (
                      <Link href={e.href} onClick={close} className="flex items-start gap-3 px-4 py-3 hover:bg-surface-2 transition-colors">{body}</Link>
                    ) : (
                      <div className="flex items-start gap-3 px-4 py-3">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          <Link href="/notifications" onClick={close} className="flex items-center justify-center gap-1.5 px-4 py-2.5 border-t border-line text-[13px] font-semibold text-brand-strong hover:bg-surface-2 transition-colors">
            View all notifications <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}
    </div>
  );
}
