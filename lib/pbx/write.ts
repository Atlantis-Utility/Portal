import "server-only";
import { coreApi, RingLogixError } from "@/lib/ringlogix";
import { dropSnapshot } from "@/lib/snapshots";
import { logChange } from "./changes";
import type { SystemCtx } from "./guard";

/**
 * The one way the Phone system area changes RingLogix:
 *   read what's there → write → read it again → log before and after.
 *
 * RingLogix answers most writes 202 "Accepted" whether or not it applied
 * them (an answer-rule PUT without `enabled` was accepted and ignored,
 * 2026-12-02), so the read-back is what says it worked: `check` decides,
 * and a write it rejects is reported as a failure, never as done.
 *
 * Writes to one domain go one at a time: RingLogix answers 429 to bursts.
 */

const queues = new Map<string, Promise<unknown>>();

function serial<T>(domain: string, run: () => Promise<T>): Promise<T> {
  const prev = queues.get(domain) ?? Promise.resolve();
  const next = prev.catch(() => null).then(run);
  queues.set(domain, next.catch(() => null));
  return next;
}

/** A core call that retries once, after a pause, on 429. */
export async function core(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown) {
  let res = await coreApi(method, path, body);
  if (res.status === 429) {
    await new Promise((r) => setTimeout(r, 1200));
    res = await coreApi(method, path, body);
  }
  return res;
}

export const ok = (s: number) => s >= 200 && s < 300;

export function refused(object: string, action: string, res: { status: number; data: unknown }): never {
  throw new RingLogixError(object, action, res.status, String((res.data as { message?: string } | null)?.message ?? "").trim());
}

/** Reads a list (empty on 404) or throws. */
export async function readList<T = Record<string, unknown>>(object: string, path: string): Promise<T[]> {
  const res = await core("GET", path);
  if (res.status === 404) return [];
  if (res.status !== 200) refused(object, "list", res);
  return (Array.isArray(res.data) ? res.data : []) as T[];
}

/** Reads one object (null on 404) or throws. */
export async function readOne<T = Record<string, unknown>>(object: string, path: string): Promise<T | null> {
  const res = await core("GET", path);
  if (res.status === 404) return null;
  if (res.status !== 200) refused(object, "read", res);
  return ((Array.isArray(res.data) ? res.data[0] : res.data) ?? null) as T | null;
}

export async function pbxWrite<T>(ctx: SystemCtx, w: {
  resource: string;
  key: string;
  action: string;
  summary: string;
  read: () => Promise<T>;
  write: () => Promise<{ status: number; data: unknown }>;
  /** Did it take? Given what's there now and what was before. Default: the write answered 2xx. */
  check?: (after: T, before: T) => boolean;
}): Promise<T> {
  return serial(ctx.domain, async () => {
    const before = await w.read();
    let after: T = before;
    try {
      const res = await w.write();
      // The assistant's saved overview of this customer no longer holds.
      await dropSnapshot(ctx.accountId, "overview");
      if (!ok(res.status)) refused(w.resource, w.action, res);
      after = await w.read();
      // RingLogix sometimes shows a change a moment late (an agent logged
      // out right after being added read back unchanged once), so look
      // again a few times before calling it not applied.
      for (let i = 0; w.check && !w.check(after, before) && i < 3; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        after = await w.read();
      }
      if (w.check && !w.check(after, before)) {
        throw new RingLogixError(w.resource, w.action, res.status, "The phone system accepted the change but didn't apply it");
      }
      await logChange(ctx, { resource: w.resource, key: w.key, action: ctx.logAs?.action ?? w.action, summary: ctx.logAs?.summary ?? w.summary, before, after });
      return after;
    } catch (err) {
      await logChange(ctx, { resource: w.resource, key: w.key, action: ctx.logAs?.action ?? w.action, summary: ctx.logAs?.summary ?? w.summary, before, after, ok: false, error: (err as Error).message });
      throw err;
    }
  });
}
