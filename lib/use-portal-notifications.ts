"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Building2, KeyRound, LogIn, Mail, Phone, Plug, Settings2, ShieldCheck, Tag, UserMinus, UserPlus, type LucideIcon } from "lucide-react";

/**
 * Portal notifications in the browser: the bell's latest few, polled while
 * the tab is open, and which of them are new to this person. "Seen" is the
 * time they last opened the bell, kept on this computer.
 */

export interface PortalNotification {
  id: string;
  accountId: string;
  at: string;
  kind: string;
  category: "users" | "access" | "accounts" | "settings";
  title: string;
  detail: string | null;
  actorEmail: string | null;
  actorName: string | null;
  href: string | null;
}

export interface NotificationsAnswer {
  events: PortalNotification[];
  more: boolean;
  missingTable: boolean;
  staff: boolean;
  accounts: Array<{ id: string; name: string }>;
}

export const CATEGORY_LABEL: Record<PortalNotification["category"], string> = {
  users: "Users",
  access: "Access",
  accounts: "Accounts",
  settings: "Settings",
};

/** One icon and tint per kind of change. */
export function lookOf(kind: string): { icon: LucideIcon; tint: string } {
  switch (kind) {
    case "user.added": return { icon: UserPlus, tint: "bg-tint-green text-ink-green" };
    case "user.removed": return { icon: UserMinus, tint: "bg-tint-rose text-ink-rose" };
    case "user.invited": return { icon: Mail, tint: "bg-tint-blue text-ink-blue" };
    case "user.first_sign_in": return { icon: LogIn, tint: "bg-tint-teal text-ink-teal" };
    case "access.changed": return { icon: ShieldCheck, tint: "bg-tint-violet text-ink-violet" };
    case "password.set": return { icon: KeyRound, tint: "bg-tint-amber text-ink-amber" };
    case "extension.changed": return { icon: Phone, tint: "bg-tint-blue text-ink-blue" };
    case "account.suspended": return { icon: Building2, tint: "bg-tint-rose text-ink-rose" };
    case "account.resumed": return { icon: Building2, tint: "bg-tint-green text-ink-green" };
    case "account.renamed":
    case "account.admin_added": return { icon: Building2, tint: "bg-brand-tint text-brand-strong" };
    case "tags.changed": return { icon: Tag, tint: "bg-tint-pink text-ink-pink" };
    case "integration.added":
    case "integration.changed":
    case "integration.removed": return { icon: Plug, tint: "bg-tint-orange text-ink-orange" };
    case "phone.changed":
    case "phone.reverted": return { icon: Phone, tint: "bg-tint-green text-ink-green" };
    case "phone.change_failed":
    case "phone.revert_failed": return { icon: Phone, tint: "bg-tint-rose text-ink-rose" };
    default: return { icon: Settings2, tint: "bg-surface-3 text-fg-muted" };
  }
}

/**
 * A notification split for display: a short label for what happened and the
 * thing it happened to. Titles like `Made "Holiday hours"` become
 * { label: "Phone system change", text: "Holiday hours" }.
 */
export function headlineOf(e: Pick<PortalNotification, "kind" | "category" | "title">): { label: string; text: string } {
  const quoted = e.title.match(/^[A-Z][a-z]+(?: back)? \u201c?"(.+)"\u201d?$/);
  const text = quoted ? quoted[1] : e.title;
  const label: Record<string, string> = {
    "phone.changed": "Phone system change",
    "phone.reverted": "Change put back",
    "phone.change_failed": "Change failed",
    "phone.revert_failed": "Put-back failed",
  };
  return { label: label[e.kind] ?? CATEGORY_LABEL[e.category] ?? "Portal", text };
}

/** "Today", "Yesterday", or the weekday/date, for grouping a list by day. */
export function dayOf(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86400000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return d.toLocaleDateString("en-US", { weekday: "long" });
  return d.toLocaleDateString("en-US", { month: "long", day: "numeric" });
}

export function timeAgo(iso: string, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "Just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d ago`;
  return new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

// ── Seen marker ────────────────────────────────────────────────────────────

const SEEN_EVENT = "portal-notifications-seen";
const seenKey = (email: string) => `notifs.seen:${email.toLowerCase()}`;

function subscribeSeen(fn: () => void) {
  window.addEventListener(SEEN_EVENT, fn);
  window.addEventListener("storage", fn);
  return () => { window.removeEventListener(SEEN_EVENT, fn); window.removeEventListener("storage", fn); };
}

export function useSeenAt(email: string): number {
  return useSyncExternalStore(
    subscribeSeen,
    () => {
      try { return Number(localStorage.getItem(seenKey(email)) || 0); } catch { return 0; }
    },
    () => 0,
  );
}

export function markSeen(email: string) {
  try { localStorage.setItem(seenKey(email), String(Date.now())); } catch { /* private mode */ }
  window.dispatchEvent(new Event(SEEN_EVENT));
}

// ── The bell's feed ────────────────────────────────────────────────────────

const POLL_MS = 60_000;

/** The newest few, refreshed every minute while the tab is visible. */
export function useLatestNotifications(enabled: boolean): NotificationsAnswer | null {
  const [answer, setAnswer] = useState<NotificationsAnswer | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const load = () => {
      if (document.hidden) return;
      fetch("/api/notifications?limit=8", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => { if (live && b) setAnswer(b as NotificationsAnswer); })
        .catch(() => {});
    };
    load();
    const t = setInterval(load, POLL_MS);
    document.addEventListener("visibilitychange", load);
    return () => { live = false; clearInterval(t); document.removeEventListener("visibilitychange", load); };
  }, [enabled]);
  return enabled ? answer : null;
}
