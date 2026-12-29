import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { requirePageAccess, ApiAuthError } from "@/lib/api-auth";
import { hasPageAccess } from "@/lib/nav-pages";
import { accountById, currentCaller, tenantDomain } from "@/lib/tenancy";
import { inScope, scopeOf, ALL_MESSAGES, type MessagesScope, type ScopedConversation } from "@/lib/messages/scope";
import { getMessageSessions } from "@/lib/ringlogix";
import { normalizeSession, type RawMessageSession } from "@/lib/ringlogix-messages";

/**
 * Who may see a conversation (supabase/migration-conversation-access.sql).
 *
 * Everyone with Messages sees a conversation unless an administrator has
 * restricted it to named users. Administrators always see everything.
 * Enforced on the server by every Messages route, so a hidden conversation
 * can't be opened, sent to or read by guessing its id.
 *
 * Before the migration is run there are no rules, and everything behaves
 * as the shared inbox it was.
 */
export interface AccessRule {
  mode: "everyone" | "restricted";
  /** Lowercased emails. */
  allowed: string[];
}

export interface Viewer {
  email: string;
  name: string;
  /** An Administrator of this account. */
  isAdmin: boolean;
  /** The account the rules are read from. */
  accountId: string;
  /** How much of Messages they see (lib/messages/scope.ts). Absent = all. */
  scope?: MessagesScope;
  /** The extension they call as, for their own internal chats. */
  extension?: string | null;
}

const db = () => createServiceRoleClient();

/**
 * The signed-in person, whether they're an administrator, and their
 * account. Holding Messages is part of it: every caller is a Messages
 * route, and the mailbox is the whole shared inbox.
 */
export async function currentViewer(): Promise<Viewer> {
  const actor = await requirePageAccess("/messages");
  const viewer: Viewer = { email: actor.email.toLowerCase(), name: actor.name, isAdmin: actor.isAdmin, accountId: actor.accountId };
  if (actor.isAdmin) return viewer;
  const caller = await currentCaller();
  const scope = scopeOf(caller.record.messagesScope);
  if (scope.mode === "all") return viewer;
  const { data } = await db().from("phone_extensions").select("extension")
    .eq("account_id", actor.accountId).eq("email", viewer.email).maybeSingle();
  return { ...viewer, scope, extension: (data?.extension as string | undefined) ?? null };
}

/** Every restriction on the account, by session id. Empty when the table doesn't exist yet. */
export async function loadRules(accountId: string): Promise<Map<string, AccessRule>> {
  const rules = new Map<string, AccessRule>();
  const { data, error } = await db().from("conversation_access").select("session_id, mode, allowed").eq("account_id", accountId);
  if (error) return rules;
  for (const r of (data ?? []) as Array<{ session_id: string; mode: AccessRule["mode"]; allowed: string[] }>) {
    rules.set(r.session_id, { mode: r.mode, allowed: (r.allowed ?? []).map((e) => e.toLowerCase()) });
  }
  return rules;
}

/**
 * Whether the viewer sees a conversation. A restriction naming them always
 * lets them in; otherwise their Messages scope decides, which needs the
 * conversation itself (without it, only an unrestricted viewer passes).
 */
export function allows(rule: AccessRule | undefined, viewer: Viewer, conv?: ScopedConversation): boolean {
  if (viewer.isAdmin) return true;
  if (rule && rule.mode === "restricted") return rule.allowed.includes(viewer.email);
  const scope = viewer.scope ?? ALL_MESSAGES;
  if (scope.mode === "all") return true;
  return conv ? inScope(scope, viewer.extension, conv) : false;
}

/**
 * For routes that act on one conversation: throws a 404 - not a 403 - when
 * the viewer may not see it, so a hidden conversation isn't even confirmed
 * to exist.
 */
export async function requireConversation(sessionId: string): Promise<Viewer> {
  const viewer = await currentViewer();
  if (!sessionId || viewer.isAdmin) return viewer;
  const { data, error } = await db()
    .from("conversation_access")
    .select("mode, allowed")
    .eq("account_id", viewer.accountId)
    .eq("session_id", sessionId)
    .maybeSingle();
  const rule: AccessRule | undefined = !error && data
    ? { mode: data.mode, allowed: (data.allowed ?? []).map((e: string) => e.toLowerCase()) }
    : undefined;
  if (rule?.mode === "restricted") {
    if (!rule.allowed.includes(viewer.email)) throw new ApiAuthError("That conversation isn't available.", 404);
    return viewer;
  }
  if ((viewer.scope ?? ALL_MESSAGES).mode === "all") return viewer;
  // A limited viewer: the conversation itself decides (its number, or whether it's their own chat).
  if (!allows(rule, viewer, await conversationById(sessionId))) {
    throw new ApiAuthError("That conversation isn't available.", 404);
  }
  return viewer;
}

/** The conversation as the mailbox has it (cached reads), for scope checks by id. */
async function conversationById(sessionId: string): Promise<ScopedConversation> {
  if (sessionId.startsWith("wa:") || sessionId.startsWith("teams:")) return { sessionId };
  const domain = await tenantDomain();
  const rows = ((await getMessageSessions(domain, "*").catch(() => [])) ?? []) as RawMessageSession[];
  const row = rows.find((r) => r.session_id === sessionId);
  // Unknown to the mailbox: nothing to match a number against, so it stays hidden.
  return row ? normalizeSession(row) : { sessionId: "unknown:" + sessionId };
}

export async function getRule(accountId: string, sessionId: string): Promise<AccessRule> {
  const { data } = await db().from("conversation_access").select("mode, allowed").eq("account_id", accountId).eq("session_id", sessionId).maybeSingle();
  return data ? { mode: data.mode, allowed: data.allowed ?? [] } : { mode: "everyone", allowed: [] };
}

export async function setRule(accountId: string, sessionId: string, rule: AccessRule, by: string): Promise<void> {
  if (rule.mode === "everyone") {
    // The default needs no row.
    const { error } = await db().from("conversation_access").delete().eq("account_id", accountId).eq("session_id", sessionId);
    if (error) throw error;
    return;
  }
  const { error } = await db().from("conversation_access").upsert({
    account_id: accountId,
    session_id: sessionId,
    mode: "restricted",
    allowed: [...new Set(rule.allowed.map((e) => e.trim().toLowerCase()).filter(Boolean))],
    updated_by: by,
    updated_at: new Date().toISOString(),
  }, { onConflict: "account_id,session_id" });
  if (error) throw error;
}

/** People on the account who could be given a conversation: everyone who holds Messages. */
export async function messagesUsers(accountId: string): Promise<Array<{ email: string; name: string; isAdmin: boolean; scope: MessagesScope; extension: string | null }>> {
  const [{ data }, account, { data: exts }] = await Promise.all([
    db().from("employees").select("name, email, data").eq("account_id", accountId),
    accountById(accountId),
    db().from("phone_extensions").select("email, extension").eq("account_id", accountId),
  ]);
  const extOf = new Map(((exts ?? []) as Array<{ email: string; extension: string }>).map((r) => [r.email.toLowerCase(), r.extension]));
  return ((data ?? []) as Array<{ name: string; email: string; data: { accessRole?: string; access?: string[]; messagesScope?: unknown } }>)
    .filter((e) => e.email)
    .map((e) => {
      const isAdmin = e.data?.accessRole === "Administrator";
      // Atlantis's own administrators hold every page (lib/api-auth.ts pageAccessOf).
      const access = isAdmin && account?.isHome ? undefined : e.data?.access ?? (isAdmin ? undefined : []);
      const email = e.email.toLowerCase();
      return {
        email, name: e.name, isAdmin, holds: hasPageAccess("/messages", access),
        scope: isAdmin ? ALL_MESSAGES : scopeOf(e.data?.messagesScope),
        extension: extOf.get(email) ?? null,
      };
    })
    .filter((e) => e.holds)
    .map(({ email, name, isAdmin, scope, extension }) => ({ email, name, isAdmin, scope, extension }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
