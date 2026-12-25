import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";

/**
 * Portal notifications (supabase/migration-portal-events.sql): what happened
 * in the portal itself, per account. Recorded by the API route that made the
 * change, never by the browser, so nobody can invent one.
 *
 * Recording is best-effort: a notification that can't be written (the
 * migration not run yet, a blip) is logged and dropped, and never fails the
 * change it describes.
 */

export type EventCategory = "users" | "access" | "accounts" | "settings";

export type EventKind =
  | "user.added"
  | "user.removed"
  | "user.invited"
  | "user.first_sign_in"
  | "access.changed"
  | "password.set"
  | "extension.changed"
  | "account.renamed"
  | "account.suspended"
  | "account.resumed"
  | "account.admin_added"
  | "tags.changed"
  | "integration.added"
  | "integration.changed"
  | "ai.changed"
  | "integration.removed"
  | "phone.changed"
  | "phone.change_failed"
  | "phone.reverted"
  | "phone.revert_failed";

const CATEGORY: Record<EventKind, EventCategory> = {
  "user.added": "users",
  "user.removed": "users",
  "user.invited": "users",
  "user.first_sign_in": "users",
  "access.changed": "access",
  "password.set": "access",
  "extension.changed": "access",
  "account.renamed": "accounts",
  "account.suspended": "accounts",
  "account.resumed": "accounts",
  "account.admin_added": "accounts",
  "tags.changed": "settings",
  "integration.added": "settings",
  "integration.changed": "settings",
  "ai.changed": "settings",
  "integration.removed": "settings",
  "phone.changed": "settings",
  "phone.change_failed": "settings",
  "phone.reverted": "settings",
  "phone.revert_failed": "settings",
};

export const EVENT_CATEGORIES: EventCategory[] = ["users", "access", "accounts", "settings"];

export interface PortalEvent {
  id: string;
  accountId: string;
  at: string;
  kind: EventKind;
  category: EventCategory;
  title: string;
  detail: string | null;
  actorEmail: string | null;
  actorName: string | null;
  href: string | null;
}

export async function recordEvent(e: {
  accountId: string;
  kind: EventKind;
  title: string;
  detail?: string | null;
  actor?: { email?: string | null; name?: string | null } | null;
  href?: string | null;
  meta?: Record<string, unknown>;
}): Promise<void> {
  // Automated test logins (reserved .invalid addresses) aren't real changes.
  if (/@example\.invalid$/i.test(e.actor?.email ?? "")) return;
  try {
    const { error } = await createServiceRoleClient().from("portal_events").insert({
      account_id: e.accountId,
      kind: e.kind,
      category: CATEGORY[e.kind],
      title: e.title.slice(0, 200),
      detail: e.detail ? e.detail.slice(0, 500) : null,
      actor_email: e.actor?.email ? e.actor.email.toLowerCase() : null,
      actor_name: e.actor?.name || null,
      href: e.href ?? null,
      meta: e.meta ?? {},
    });
    if (error) console.error("[portal-events] not recorded:", e.kind, error.message);
  } catch (err) {
    console.error("[portal-events] not recorded:", e.kind, err instanceof Error ? err.message : err);
  }
}

interface Row {
  id: string;
  account_id: string;
  at: string;
  kind: EventKind;
  category: EventCategory;
  title: string;
  detail: string | null;
  actor_email: string | null;
  actor_name: string | null;
  href: string | null;
}

/**
 * Newest first. `accountId` null = every account (Atlantis staff only; the
 * route decides). `before` pages back from an earlier answer's last `at`.
 */
export async function listEvents(opts: {
  accountId: string | null;
  category?: EventCategory | null;
  q?: string | null;
  before?: string | null;
  limit?: number;
}): Promise<{ events: PortalEvent[]; more: boolean; missingTable: boolean }> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 100);
  let query = createServiceRoleClient()
    .from("portal_events")
    .select("id, account_id, at, kind, category, title, detail, actor_email, actor_name, href")
    .order("at", { ascending: false })
    .limit(limit + 1);
  if (opts.accountId) query = query.eq("account_id", opts.accountId);
  if (opts.category) query = query.eq("category", opts.category);
  if (opts.before) query = query.lt("at", opts.before);
  if (opts.q) {
    // Commas and brackets would break PostgREST's or() syntax.
    const term = opts.q.replace(/[,()%*\\]/g, " ").trim().slice(0, 80);
    if (term) query = query.or(`title.ilike.*${term}*,detail.ilike.*${term}*,actor_name.ilike.*${term}*,actor_email.ilike.*${term}*`);
  }
  const { data, error } = await query;
  if (error) {
    // The migration hasn't been run: say so instead of failing the page.
    if (/portal_events/.test(error.message) && /(does not exist|schema cache)/i.test(error.message)) {
      return { events: [], more: false, missingTable: true };
    }
    throw new Error(error.message);
  }
  const rows = (data ?? []) as Row[];
  return {
    events: rows.slice(0, limit).map((r) => ({
      id: r.id,
      accountId: r.account_id,
      at: r.at,
      kind: r.kind,
      category: r.category,
      title: r.title,
      detail: r.detail,
      actorEmail: r.actor_email,
      actorName: r.actor_name,
      href: r.href,
    })),
    more: rows.length > limit,
    missingTable: false,
  };
}

// ── First sign-in ──────────────────────────────────────────────────────────

/** Logins made before notifications existed are marked seen without one. */
const EVENTS_SINCE = Date.parse("2026-12-17T00:00:00Z");
const checked = new Set<string>();

/**
 * Notes a person's first time in the portal, once. Called from /api/me
 * (every page load), so each login is looked at once per server process
 * and remembered on the login itself (`app_metadata.portal_seen`).
 */
export async function noteFirstSignIn(c: { uid: string; email: string; name: string; employeeId: string; home: { id: string } }): Promise<void> {
  if (!c.uid || checked.has(c.uid)) return;
  checked.add(c.uid);
  try {
    const db = createServiceRoleClient();
    const { data, error } = await db.auth.admin.getUserById(c.uid);
    if (error || !data.user) return;
    const meta = (data.user.app_metadata ?? {}) as Record<string, unknown>;
    if (meta.portal_seen) return;
    await db.auth.admin.updateUserById(c.uid, { app_metadata: { ...meta, portal_seen: true } });
    if (Date.parse(data.user.created_at) < EVENTS_SINCE) return;
    await recordEvent({
      accountId: c.home.id,
      kind: "user.first_sign_in",
      title: `${c.name || c.email} signed in for the first time`,
      detail: c.email,
      actor: { email: c.email, name: c.name },
      href: c.employeeId ? `/employees/${c.employeeId}` : "/employees",
    });
  } catch (err) {
    console.error("[portal-events] first sign-in check failed:", err instanceof Error ? err.message : err);
  }
}
