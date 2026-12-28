"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Bell, BellOff, CheckCheck, ArrowRight } from "lucide-react";
import { dayOf, headlineOf, lookOf, markSeen, timeAgo, useLatestNotifications, useSeenAt } from "@/lib/use-portal-notifications";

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
  const groups: Array<[string, typeof events]> = [];
  for (const e of events) {
    const day = dayOf(e.at);
    const last = groups[groups.length - 1];
    if (last && last[0] === day) last[1].push(e); else groups.push([day, [e]]);
  }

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
          <div className="flex items-center gap-2 px-4 py-3.5 border-b border-line">
            <div className="min-w-0">
              <p className="font-display text-[15px] font-bold text-fg leading-tight">Notifications</p>
              <p className="text-[12px] text-fg-subtle">{unread > 0 ? `${unread} new` : "You're up to date"}</p>
            </div>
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
            <div className="max-h-[28rem] overflow-y-auto">
              {groups.map(([day, list]) => (
                <section key={day}>
                  <p className="sticky top-0 z-10 bg-surface/95 backdrop-blur px-4 pt-3 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">{day}</p>
                  <ul className="px-2 pb-2 space-y-0.5">
                    {list.map((e) => {
                      const { icon: Icon, tint } = lookOf(e.kind);
                      const { label, text } = headlineOf(e);
                      const fresh = Date.parse(e.at) > seenAt;
                      const account = feed.staff ? accountName.get(e.accountId) : undefined;
                      const actor = e.actorName || e.actorEmail;
                      const body = (
                        <>
                          <span className={`w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 ${tint}`}><Icon className="w-[18px] h-[18px]" strokeWidth={1.9} /></span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-baseline gap-2">
                              <span className="text-[11.5px] font-semibold text-fg-muted truncate">{label}</span>
                              <span className="ml-auto text-[11px] text-fg-subtle tabular-nums shrink-0">{timeAgo(e.at)}</span>
                            </span>
                            <span className={`block text-[13.5px] leading-snug mt-0.5 line-clamp-2 ${fresh ? "font-semibold text-fg" : "font-medium text-fg"}`}>{text}</span>
                            {(account || actor) && (
                              <span className="flex items-center gap-1.5 mt-1.5 min-w-0">
                                {account && <span className="badge badge-neutral max-w-[55%] truncate">{account}</span>}
                                {actor && <span className="text-[11.5px] text-fg-subtle truncate">by {actor}</span>}
                              </span>
                            )}
                          </span>
                          <span className={`mt-1 w-2 h-2 rounded-full shrink-0 ${fresh ? "bg-brand" : "bg-transparent"}`} aria-label={fresh ? "New" : undefined} />
                        </>
                      );
                      const row = `flex items-start gap-3 rounded-[12px] px-2.5 py-2.5 ${fresh ? "bg-brand-tint/35" : ""}`;
                      return (
                        <li key={e.id}>
                          {e.href ? (
                            <Link href={e.href} onClick={close} className={`${row} hover:bg-surface-2 transition-colors`}>{body}</Link>
                          ) : (
                            <div className={row}>{body}</div>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>
          )}

          <Link href="/notifications" onClick={close} className="flex items-center justify-center gap-1.5 px-4 py-2.5 border-t border-line text-[13px] font-semibold text-brand-strong hover:bg-surface-2 transition-colors">
            View all notifications <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>
      )}
    </div>
  );
}
