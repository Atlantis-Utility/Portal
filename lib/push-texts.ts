import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { accountById } from "@/lib/tenancy";
import { getMessageSessions, isConfigured } from "@/lib/ringlogix";
import { normalizeSession, dedupeConversations, type RawMessageSession } from "@/lib/ringlogix-messages";
import { allows, loadRules, messagesUsers } from "@/lib/messages/access";
import { accountsWithDevices, deviceOwners, pushConfigured, sendPush } from "@/lib/push";
import { formatPhone } from "@/lib/utils";

/**
 * "New text" notifications for the portal app, run by the every-minute
 * timer. For each account with the app on someone's phone it reads the
 * mailbox once (the same call the Messages badge makes) and compares each
 * conversation's last message time with the one saved last run
 * (snapshots, kind "push_texts"). A conversation whose newest message is
 * theirs, unread and newer than before is told to everyone with the app who
 * may see that conversation (the Messages access rules).
 *
 * The first run on an account only saves the times, so installing the app
 * doesn't set off a notification for every old unread conversation.
 */

const KIND = "push_texts";
const db = () => createServiceRoleClient();

export async function runDuePushTexts(): Promise<Array<{ account: string; sent: number }>> {
  const cfg = pushConfigured();
  if ((!cfg.android && !cfg.ios) || !isConfigured()) return [];
  const out: Array<{ account: string; sent: number }> = [];
  for (const accountId of await accountsWithDevices()) {
    try {
      out.push({ account: accountId, sent: await checkAccount(accountId) });
    } catch (err) {
      console.error("[push-texts]", accountId, err instanceof Error ? err.message : err);
    }
  }
  return out;
}

async function checkAccount(accountId: string): Promise<number> {
  const account = await accountById(accountId);
  if (!account || account.status === "suspended") return 0;
  const rows = ((await getMessageSessions(account.domain, "*")) ?? []) as RawMessageSession[];
  const convos = dedupeConversations(
    rows.map(normalizeSession).filter((c) => c.sessionId && (c.lastMessage || c.hasMedia)),
  );

  const { data: saved } = await db().from("snapshots").select("data").eq("account_id", accountId).eq("kind", KIND).maybeSingle();
  const seen = ((saved?.data as Record<string, number> | undefined) ?? null);
  const next: Record<string, number> = {};
  for (const c of convos) next[c.sessionId] = c.lastAt;
  await db().from("snapshots").upsert(
    { account_id: accountId, kind: KIND, data: next, fetched_at: new Date().toISOString() },
    { onConflict: "account_id,kind" },
  );
  if (!seen) return 0;

  const fresh = convos.filter((c) => c.unread && c.theirTurn && !c.muted && c.lastAt > (seen[c.sessionId] ?? 0)
    // Never a burst for something days old that just changed state.
    && Date.now() - c.lastAt < 15 * 60_000);
  if (!fresh.length) return 0;

  const [owners, people, rules] = await Promise.all([deviceOwners(accountId), messagesUsers(accountId), loadRules(accountId)]);
  const withApp = people.filter((p) => owners.includes(p.email));
  let sent = 0;
  for (const c of fresh.slice(0, 20)) {
    const to = withApp.filter((p) => allows(rules.get(c.sessionId), { ...p, accountId }, c)).map((p) => p.email);
    if (!to.length) continue;
    const who = c.name || (c.isGroup ? "Group text" : formatPhone(c.remote) || "New text");
    const r = await sendPush(accountId, to, {
      title: who,
      body: c.lastMessage ? c.lastMessage.slice(0, 160) : "Sent a photo",
      url: `/messages?session=${encodeURIComponent(c.sessionId)}`,
      tag: `text-${c.sessionId}`,
    });
    sent += r.sent;
  }
  return sent;
}
