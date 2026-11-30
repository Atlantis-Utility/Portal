
import { hasPageAccess } from "./nav-pages";

export type LogCategory =
  | "auth"
  | "employees"
  | "projects"
  | "settings"
  | "access"
  | "network"
  | "system"
  | "notification";

export interface ActivityLogEntry {
  id: string;
  userId: string | null;    // null = admin
  userName: string;
  category: LogCategory;
  action: string;           // short title e.g. "Added employee"
  detail: string;           // full human-readable description
  timestamp: string;
  metadata?: Record<string, string | number | boolean>;
}

import { accountKey } from "./account-storage";

/** Per account (lib/account-storage.ts): a customer's log is theirs alone. */
const KEY = "activity_log";
const MAX = 500;

// ── Internals ─────────────────────────────────────────────────────────────────

function readAll(): ActivityLogEntry[] {
  if (typeof window === "undefined") return [];
  try { return JSON.parse(localStorage.getItem(accountKey(KEY)) ?? "[]"); }
  catch { return []; }
}

function writeAll(entries: ActivityLogEntry[]): void {
  // Logging activity is a side effect, not the operation the caller actually
  // cares about — a full localStorage quota (QuotaExceededError, which isn't
  // a plain Error instance) must never bubble up and get mistaken for the
  // real save/delete/etc. failing.
  try {
    localStorage.setItem(accountKey(KEY), JSON.stringify(entries.slice(0, MAX)));
  } catch (err) {
    console.error("[activity-log] Failed to persist entry:", err);
  }
}

function resolveUser(): { id: string | null; name: string } {
  if (typeof window === "undefined") return { id: null, name: "Admin" };
  const id = localStorage.getItem("current_user_id");
  if (!id) {
    const adminName = localStorage.getItem("current_user_name") ?? "Admin";
    return { id: null, name: adminName };
  }
  // Name is stored in localStorage by the auth context on login
  const name = localStorage.getItem("current_user_name") ?? `User (${id.slice(0, 8)})`;
  return { id, name };
}

// ── Public API ────────────────────────────────────────────────────────────────

export function logActivity(params: {
  category: LogCategory;
  action: string;
  detail: string;
  metadata?: Record<string, string | number | boolean>;
}): void {
  if (typeof window === "undefined") return;

  const user = resolveUser();
  const entry: ActivityLogEntry = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    userId: user.id,
    userName: user.name,
    category: params.category,
    action: params.action,
    detail: params.detail,
    timestamp: new Date().toISOString(),
    metadata: params.metadata,
  };

  writeAll([entry, ...readAll()]);

  // Let the log page refresh in real-time
  window.dispatchEvent(new CustomEvent("activity-log-entry", { detail: entry }));
}

/**
 * The entries this person may read. An entry tagged with the page it's
 * about — which is what addNotification records — is withheld from somebody
 * who doesn't hold that page, so the feed the bell opens says the same
 * thing the badge counted. `access` undefined means unrestricted, as
 * everywhere else.
 */
export function visibleLogs(entries: ActivityLogEntry[], access: string[] | undefined): ActivityLogEntry[] {
  if (!access) return entries;
  return entries.filter((e) => {
    const page = e.metadata?.page;
    return typeof page !== "string" || hasPageAccess(page, access);
  });
}

export function getLogs(): ActivityLogEntry[] {
  return readAll();
}

export function clearLogs(): void {
  writeAll([]);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("activity-log-entry"));
  }
}

export function getLogCount(): number {
  return readAll().length;
}
