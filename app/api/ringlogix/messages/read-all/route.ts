import { NextResponse } from "next/server";
import { tenantDomain } from "@/lib/tenancy";
import { allows, currentViewer, loadRules } from "@/lib/messages/access";
import { ApiAuthError } from "@/lib/api-auth";
import { getMessageSessions, invalidateRinglogixCache as invalidate, isConfigured, setMessageSessionStatus } from "@/lib/ringlogix";
import { ringlogixFailure } from "@/lib/ringlogix-response";
import { markRead, waIdOf, waUnreadSessions } from "@/lib/whatsapp";
import { normalizeSession, type RawMessageSession } from "@/lib/ringlogix-messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const isUnread = (s: RawMessageSession) => String(s.last_status ?? "").toLowerCase() === "unread";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const throttled = (err: unknown) => /429|too many|rate limit/i.test(String((err as Error)?.message));

/** The phone system answers 429 to bursts ("try again in 1 seconds"), reads included. */
async function patiently<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await fn(); }
    catch (err) {
      if (!throttled(err) || attempt >= 4) throw err;
      await sleep(1100 * (attempt + 1));
    }
  }
}

/**
 * Marks every conversation the caller can see as read, in one request.
 *
 * Done here rather than one browser request per conversation: those each
 * re-read the whole mailbox, a burst of them gets throttled, and a poll
 * landing in the middle repaints stale "unread" flags. This reads the
 * mailbox once, marks every unread row (a conversation can sit on more
 * than one extension, and each holds its own flag), re-reads, and retries
 * whatever didn't stick, so what it reports is what the badge will show.
 */
export async function POST() {
  try {
    const viewer = await currentViewer();
    const rules = await loadRules(viewer.accountId);
    let marked = 0;

    // WhatsApp threads live in our own table.
    for (const id of await waUnreadSessions(viewer.accountId).catch(() => [] as string[])) {
      const waId = waIdOf(id);
      if (!waId || !allows(rules.get(id), viewer, { sessionId: id })) continue;
      await markRead(viewer.accountId, waId).then(() => { marked++; }, () => {});
    }

    if (!isConfigured()) return NextResponse.json({ ok: true, marked, remaining: 0 });
    const domain = await tenantDomain();

    const pending = async () => {
      invalidate("rl:messagesession");
      const rows = ((await patiently(() => getMessageSessions(domain, "*"))) ?? []) as RawMessageSession[];
      return rows.filter((s) => s.session_id && isUnread(s) && allows(rules.get(s.session_id), viewer, normalizeSession(s)));
    };

    let todo = await pending();
    for (let round = 0; round < 3 && todo.length; round++) {
      for (const s of todo) {
        try {
          await patiently(() => setMessageSessionStatus({ domain, user: s.user ?? "", sessionId: s.session_id!, read: true }));
          if (round === 0) marked++;
        } catch { /* left unread; the next round re-reads and tries again */ }
      }
      // The phone system can show a write a moment late.
      await sleep(round === 0 ? 600 : 1500);
      todo = await pending();
    }

    return NextResponse.json({ ok: todo.length === 0, marked, remaining: todo.length });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return ringlogixFailure(err);
  }
}
