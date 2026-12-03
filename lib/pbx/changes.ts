import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import type { SystemCtx } from "./guard";

/**
 * The change log (pbx_changes, supabase/migration-pbx-changes.sql): every
 * change made from the Phone system area, with before and after. Logging
 * never blocks a change: if the table isn't there yet, the change still
 * happens and the miss is reported once.
 */

export interface Change {
  id: number;
  by: string;
  resource: string;
  key: string;
  action: string;
  summary: string;
  before: unknown;
  after: unknown;
  ok: boolean;
  error: string | null;
  at: string;
}

let warned = false;

export async function logChange(
  ctx: SystemCtx,
  c: { resource: string; key: string; action: string; summary: string; before?: unknown; after?: unknown; ok?: boolean; error?: string },
) {
  const { error } = await createServiceRoleClient().from("pbx_changes").insert({
    account_id: ctx.accountId,
    by_email: ctx.by,
    resource: c.resource,
    key: c.key,
    action: c.action,
    summary: c.summary,
    before: c.before ?? null,
    after: c.after ?? null,
    ok: c.ok ?? true,
    error: c.error ?? null,
  });
  if (error && !warned) {
    warned = true;
    console.error("[pbx] change log not written (run supabase/migration-pbx-changes.sql):", error.message);
  }
}

export async function listChanges(accountId: string, limit = 200): Promise<{ changes: Change[]; missing: boolean }> {
  const { data, error } = await createServiceRoleClient()
    .from("pbx_changes")
    .select("id, by_email, resource, key, action, summary, before, after, ok, error, created_at")
    .eq("account_id", accountId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) {
    if (/pbx_changes/.test(error.message)) return { changes: [], missing: true };
    throw error;
  }
  return {
    missing: false,
    changes: (data ?? []).map((r) => ({
      id: Number(r.id),
      by: String(r.by_email),
      resource: String(r.resource),
      key: String(r.key),
      action: String(r.action),
      summary: String(r.summary ?? ""),
      before: r.before,
      after: r.after,
      ok: Boolean(r.ok),
      error: r.error ? String(r.error) : null,
      at: String(r.created_at),
    })),
  };
}
