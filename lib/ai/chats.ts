import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { exactEmail, type Caller } from "@/lib/tenancy";

/**
 * The assistant's saved conversations (supabase/migration-ai-chats.sql).
 * Each belongs to one person on one account, by email, so the portal and the
 * ERP (which acts as the same person) see the same history.
 */

const db = () => createServiceRoleClient();
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BYTES = 400_000;

export class ChatError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

export function chatId(raw: string): string {
  if (!ID.test(raw)) throw new ChatError("Which conversation?", 404);
  return raw.toLowerCase();
}

function owned(me: Caller) {
  return { account: me.account.id, email: exactEmail(me.email) };
}

/** The person's conversations, newest first; `missing` until the migration has run. */
export async function listChats(me: Caller) {
  const o = owned(me);
  const { data, error } = await db().from("ai_chats").select("id, title, updated_at")
    .eq("account_id", o.account).ilike("email", o.email).order("updated_at", { ascending: false }).limit(100);
  if (error) {
    if (/ai_chats/.test(error.message)) return { chats: [], missing: true };
    throw error;
  }
  return { chats: data ?? [], missing: false };
}

export async function getChat(me: Caller, id: string) {
  const o = owned(me);
  const { data, error } = await db().from("ai_chats").select("id, title, messages, outcomes, updated_at")
    .eq("id", id).eq("account_id", o.account).ilike("email", o.email).maybeSingle();
  if (error) throw error;
  if (!data) throw new ChatError("That conversation isn't there any more.", 404);
  return data;
}

type Stored = { id?: unknown; pending?: unknown } & Record<string, unknown>;

/** Create or replace a conversation the person owns. */
export async function saveChat(me: Caller, id: string, body: { title?: unknown; messages?: unknown; outcomes?: unknown }) {
  let messages = (Array.isArray(body.messages) ? body.messages.slice(-80) : []) as Stored[];
  const outcomes = body.outcomes && typeof body.outcomes === "object" && !Array.isArray(body.outcomes) ? body.outcomes : {};
  const title = String(body.title ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (JSON.stringify({ messages, outcomes }).length > MAX_BYTES) throw new ChatError("This conversation is too long to save. Start a new one.", 413);
  const o = owned(me);
  const { data: existing } = await db().from("ai_chats").select("id, account_id, email, messages").eq("id", id).maybeSingle();
  if (existing && (existing.account_id !== o.account || existing.email.toLowerCase() !== me.email.toLowerCase())) throw new ChatError("That conversation isn't yours.", 404);
  // An answer the server finished in the background wins over the browser's
  // older copy that still shows it pending.
  const done = new Map(((existing?.messages ?? []) as Stored[]).filter((m) => m && !m.pending && m.id).map((m) => [m.id, m]));
  messages = messages.map((m) => (m && m.pending && done.has(m.id) ? done.get(m.id)! : m));
  const now = new Date().toISOString();
  const row = { id, account_id: o.account, email: me.email.toLowerCase(), title, messages, outcomes, updated_at: now };
  const { error } = existing
    ? await db().from("ai_chats").update(row).eq("id", id).eq("account_id", o.account)
    : await db().from("ai_chats").insert({ ...row, created_at: now });
  if (error) throw error;
}

export async function deleteChat(me: Caller, id: string) {
  const o = owned(me);
  const { error } = await db().from("ai_chats").delete().eq("id", id).eq("account_id", o.account).ilike("email", o.email);
  if (error) throw error;
}

/**
 * Put a finished answer in place of its pending placeholder (the reply is
 * worked out after the request has been answered, so it lands here even if
 * the person closed the tab). Only the messages column changes.
 */
export async function finishTurn(me: Caller, id: string, messageId: string, reply: Record<string, unknown>) {
  const o = owned(me);
  const { data } = await db().from("ai_chats").select("messages").eq("id", id).eq("account_id", o.account).ilike("email", o.email).maybeSingle();
  if (!data) return;
  const messages = ((data.messages ?? []) as Stored[]).map((m) => (m?.id === messageId ? { ...reply, id: messageId, role: "assistant" } : m));
  await db().from("ai_chats").update({ messages, updated_at: new Date().toISOString() }).eq("id", id).eq("account_id", o.account);
}
