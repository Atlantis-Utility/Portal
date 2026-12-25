import "server-only";
import { after } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";

/**
 * Saved copies of slow phone-system reads, in the `snapshots` table
 * (migration-snapshots.sql), so they survive the server restarting.
 *
 * - Younger than `freshMs`: answered from the copy.
 * - Older, but younger than `staleMs`: answered from the copy at once, and a
 *   fresh one is read after the response (`after`), for next time.
 * - Older still, or none: read now, saved, answered.
 *
 * Without the table (migration not run) it simply reads live every time.
 * One refresh per account and kind at a time on each server.
 */

const refreshing = new Map<string, Promise<unknown>>();

export interface Snapshot<T> { data: T; at: string }

async function saved<T>(accountId: string, kind: string): Promise<Snapshot<T> | null> {
  const { data, error } = await createServiceRoleClient().from("snapshots").select("data, fetched_at").eq("account_id", accountId).eq("kind", kind).maybeSingle();
  if (error || !data) return null;
  return { data: data.data as T, at: String(data.fetched_at) };
}

function refresh<T>(accountId: string, kind: string, read: () => Promise<T>): Promise<Snapshot<T>> {
  const key = `${accountId}:${kind}`;
  const running = refreshing.get(key);
  if (running) return running as Promise<Snapshot<T>>;
  const p = (async () => {
    const data = await read();
    const at = new Date().toISOString();
    await createServiceRoleClient().from("snapshots").upsert({ account_id: accountId, kind, data, fetched_at: at }).then(() => null, () => null);
    return { data, at };
  })().finally(() => refreshing.delete(key));
  refreshing.set(key, p);
  return p;
}

export async function snapshot<T>(accountId: string, kind: string, opts: { freshMs: number; staleMs: number }, read: () => Promise<T>): Promise<Snapshot<T>> {
  const copy = await saved<T>(accountId, kind).catch(() => null);
  const age = copy ? Date.now() - new Date(copy.at).getTime() : Infinity;
  if (copy && age < opts.freshMs) return copy;
  if (copy && age < opts.staleMs) {
    const later = () => refresh(accountId, kind, read).then(() => undefined, () => undefined);
    try { after(later); } catch { void later(); }
    return copy;
  }
  return refresh(accountId, kind, read);
}

/** Read now and save, whatever the copy's age (the every-minute timer). */
export function refreshSnapshot<T>(accountId: string, kind: string, read: () => Promise<T>): Promise<Snapshot<T>> {
  return refresh(accountId, kind, read);
}

/** Forget a copy after the portal changes what it describes. */
export async function dropSnapshot(accountId: string, kind: string): Promise<void> {
  await createServiceRoleClient().from("snapshots").delete().eq("account_id", accountId).eq("kind", kind).then(() => null, () => null);
}

/**
 * For the every-minute timer: keep the saved voicemail copy of every account
 * with the assistant on no more than a minute or two old, so "who left a
 * voicemail" never waits on reading every mailbox.
 */
export async function refreshDueSnapshots(): Promise<Array<{ account: string; ok: boolean }>> {
  const { loadVoicemails } = await import("@/lib/inbox");
  const db = createServiceRoleClient();
  const { data: accounts } = await db.from("accounts").select("id, name, domain").eq("ai_assistant", true).not("domain", "is", null);
  const out: Array<{ account: string; ok: boolean }> = [];
  for (const a of accounts ?? []) {
    const copy = await saved(a.id, "voicemails").catch(() => null);
    if (copy && Date.now() - new Date(copy.at).getTime() < 50_000) continue;
    const ok = await refresh(a.id, "voicemails", () => loadVoicemails(String(a.domain))).then(() => true, () => false);
    out.push({ account: a.name, ok });
  }
  return out;
}
