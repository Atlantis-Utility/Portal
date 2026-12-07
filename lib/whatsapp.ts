import "server-only";
import { createServiceRoleClient } from "./supabase/server";
import { secretOf, type IntegrationRow } from "./integrations/store";
import { hmacHex, safeEqual } from "./integrations/crypto";
import type { SmsConversation, SmsMessage } from "./ringlogix-messages";

/**
 * WhatsApp, through Meta's WhatsApp Cloud API.
 *
 * An account's connection is its `integrations` row with provider
 * "whatsapp": config { phoneNumberId, wabaId }, secret { accessToken,
 * appSecret }. Meta posts incoming messages and delivery updates to that
 * row's private webhook URL (/api/whatsapp/hook/<token>); every post is
 * checked against the app secret (X-Hub-Signature-256) before it's read.
 *
 * Messages are kept in `whatsapp_messages`, one thread per customer number
 * (wa_id). Free-form replies are only allowed within 24 hours of the
 * customer's last message; after that Meta insists on an approved template.
 */

export const GRAPH = "https://graph.facebook.com/v23.0";
/** Meta's customer-service window: free-form replies only this long after their last message. */
export const WINDOW_MS = 24 * 60 * 60 * 1000;

export class WhatsAppError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const db = () => createServiceRoleClient();
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

// ── The connection ───────────────────────────────────────────────────────

export interface WaConnection {
  row: IntegrationRow;
  phoneNumberId: string;
  wabaId: string;
  token: string;
  appSecret: string;
}

export function connectionOf(row: IntegrationRow): WaConnection {
  const s = secretOf(row);
  return {
    row,
    phoneNumberId: str(row.config.phoneNumberId).trim(),
    wabaId: str(row.config.wabaId).trim(),
    token: s.accessToken ?? "",
    appSecret: s.appSecret ?? "",
  };
}

/** The account's WhatsApp connection, or null if it has none switched on. */
export async function connectionFor(accountId: string): Promise<WaConnection | null> {
  const { data } = await db().from("integrations").select("*").eq("account_id", accountId).eq("provider", "whatsapp").eq("enabled", true).order("created_at").limit(1);
  const row = (data ?? [])[0] as IntegrationRow | undefined;
  return row ? connectionOf(row) : null;
}

/** Proves the webhook post came from Meta: HMAC-SHA256 of the raw body with the app secret. */
export function signedByMeta(c: WaConnection, rawBody: string, header: string | null): boolean {
  if (!c.appSecret || !header?.startsWith("sha256=")) return false;
  return safeEqual(header.slice(7), hmacHex(c.appSecret, rawBody));
}

// ── Graph API ────────────────────────────────────────────────────────────

async function graph<T = Record<string, unknown>>(c: Pick<WaConnection, "token">, path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${GRAPH}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${c.token}`, ...(init.body && !(init.body instanceof FormData) ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(20_000),
      cache: "no-store",
    });
  } catch {
    throw new WhatsAppError("Couldn't reach WhatsApp.", 502);
  }
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string; code?: number; error_user_msg?: string; error_data?: { details?: string } } } & T;
  if (!res.ok || body.error) {
    const e = body.error ?? {};
    const why = e.error_data?.details || e.error_user_msg || e.message || `answered ${res.status}`;
    // 190: the token expired or was revoked; 131047: outside the 24-hour window.
    if (e.code === 190) throw new WhatsAppError("WhatsApp no longer accepts this connection's access token. Paste a new permanent token in Integrations.", 401);
    if (e.code === 131047) throw new WhatsAppError("It's been more than 24 hours since they last wrote, so WhatsApp only allows an approved template now.", 400);
    throw new WhatsAppError(`WhatsApp: ${why}`, res.status >= 500 ? 502 : 400);
  }
  return body as T;
}

/** What the connection test reports: the number and its business name. */
export async function describeNumber(c: Pick<WaConnection, "token" | "phoneNumberId">): Promise<{ number: string; name: string; quality: string }> {
  const n = await graph<{ display_phone_number?: string; verified_name?: string; quality_rating?: string }>(c, `/${encodeURIComponent(c.phoneNumberId)}?fields=display_phone_number,verified_name,quality_rating`);
  return { number: str(n.display_phone_number), name: str(n.verified_name), quality: str(n.quality_rating) };
}

// ── Threads and messages ─────────────────────────────────────────────────

export interface WaMessage {
  id: number;
  waMessageId: string | null;
  waId: string;
  direction: "in" | "out";
  type: string;
  body: string;
  mediaId: string | null;
  mediaMime: string | null;
  mediaName: string | null;
  status: string;
  error: string | null;
  sentBy: string | null;
  at: string;
}

export interface WaThread {
  waId: string;
  name: string;
  lastBody: string;
  lastType: string;
  lastDirection: "in" | "out";
  lastAt: string;
  /** Their last message, for the 24-hour window. */
  lastInboundAt: string | null;
  unread: number;
}

type Row = Record<string, unknown>;
const toMessage = (r: Row): WaMessage => ({
  id: Number(r.id),
  waMessageId: (r.wa_message_id as string) ?? null,
  waId: str(r.wa_id),
  direction: r.direction === "out" ? "out" : "in",
  type: str(r.type) || "text",
  body: str(r.body),
  mediaId: (r.media_id as string) ?? null,
  mediaMime: (r.media_mime as string) ?? null,
  mediaName: (r.media_name as string) ?? null,
  status: str(r.status),
  error: (r.error as string) ?? null,
  sentBy: (r.sent_by_name as string) || null,
  at: str(r.created_at),
});

/** Every thread, newest first, from the messages kept. */
export async function listThreads(accountId: string): Promise<WaThread[]> {
  // PostgREST stops at 1000 rows a request, so page through.
  const rows: Row[] = [];
  for (let from = 0; from < 50_000; from += 1000) {
    const { data, error } = await db().from("whatsapp_messages").select("wa_id, contact_name, direction, type, body, status, created_at")
      .eq("account_id", accountId).order("created_at", { ascending: false }).order("id", { ascending: false }).range(from, from + 999);
    if (error) {
      if (/whatsapp_messages/.test(error.message)) return [];
      throw new WhatsAppError(error.message, 500);
    }
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  const threads = new Map<string, WaThread>();
  for (const r of rows) {
    const waId = str(r.wa_id);
    let t = threads.get(waId);
    if (!t) {
      t = { waId, name: "", lastBody: str(r.body), lastType: str(r.type), lastDirection: r.direction === "out" ? "out" : "in", lastAt: str(r.created_at), lastInboundAt: null, unread: 0 };
      threads.set(waId, t);
    }
    if (!t.name && r.contact_name) t.name = str(r.contact_name);
    if (r.direction === "in") {
      if (!t.lastInboundAt) t.lastInboundAt = str(r.created_at);
      if (r.status === "received") t.unread++;
    }
  }
  return [...threads.values()];
}

export async function threadMessages(accountId: string, waId: string, limit = 300): Promise<WaMessage[]> {
  const { data, error } = await db().from("whatsapp_messages").select("*").eq("account_id", accountId).eq("wa_id", waId)
    .order("created_at", { ascending: false }).limit(limit);
  if (error) throw new WhatsAppError(error.message, 500);
  return (data ?? []).map(toMessage).reverse();
}

/** Marks their messages read here, and tells WhatsApp (blue ticks) for the latest. */
export async function markRead(accountId: string, waId: string): Promise<void> {
  const { data } = await db().from("whatsapp_messages").update({ status: "read", updated_at: new Date().toISOString() })
    .eq("account_id", accountId).eq("wa_id", waId).eq("direction", "in").eq("status", "received").select("wa_message_id, created_at");
  const latest = (data ?? []).sort((a, b) => str(b.created_at).localeCompare(str(a.created_at)))[0];
  if (!latest?.wa_message_id) return;
  const c = await connectionFor(accountId);
  if (!c) return;
  await graph(c, `/${encodeURIComponent(c.phoneNumberId)}/messages`, {
    method: "POST",
    body: JSON.stringify({ messaging_product: "whatsapp", status: "read", message_id: latest.wa_message_id }),
  }).catch(() => {});
}

// ── Sending ──────────────────────────────────────────────────────────────

/** Digits with country code, as WhatsApp addresses people. A 10-digit number is taken as US. */
export function waNumber(raw: string): string {
  const d = str(raw).replace(/\D/g, "");
  if (d.length === 10) return `1${d}`;
  return d.length >= 8 && d.length <= 15 ? d : "";
}

async function lastInbound(accountId: string, waId: string): Promise<number | null> {
  const { data } = await db().from("whatsapp_messages").select("created_at").eq("account_id", accountId).eq("wa_id", waId).eq("direction", "in")
    .order("created_at", { ascending: false }).limit(1);
  const at = data?.[0]?.created_at;
  return at ? Date.parse(String(at)) : null;
}

export interface SendInput {
  to: string;
  text?: string;
  /** An approved template, for starting a conversation or after 24 hours. */
  template?: { name: string; language: string; params?: string[] };
  file?: File;
}

export const MAX_MEDIA_BYTES = 4 * 1024 * 1024; // Vercel refuses request bodies over 4.5 MB

function mediaKind(mime: string): "image" | "video" | "audio" | "document" {
  if (/^image\/(jpeg|png)$/.test(mime)) return "image";
  if (/^video\/(mp4|3gpp)$/.test(mime)) return "video";
  if (/^audio\//.test(mime)) return "audio";
  return "document";
}

export async function sendMessage(actor: { accountId: string; email: string; name: string }, input: SendInput): Promise<WaMessage> {
  const c = await connectionFor(actor.accountId);
  if (!c) throw new WhatsAppError("WhatsApp isn't connected. Connect it in Integrations.", 409);
  const to = waNumber(input.to);
  if (!to) throw new WhatsAppError("That isn't a WhatsApp number. Include the country code.");
  const text = str(input.text).trim();

  let payload: Record<string, unknown>;
  let type = "text";
  let body = text;
  let media: { id: string; mime: string; name: string } | null = null;

  if (input.template) {
    const t = input.template;
    type = "template";
    body = `Template: ${t.name}${t.params?.length ? ` (${t.params.join(", ")})` : ""}`;
    payload = {
      type: "template",
      template: {
        name: t.name,
        language: { code: t.language },
        ...(t.params?.length ? { components: [{ type: "body", parameters: t.params.map((p) => ({ type: "text", text: p })) }] } : {}),
      },
    };
  } else {
    const since = await lastInbound(actor.accountId, to);
    if (!since || Date.now() - since > WINDOW_MS) {
      throw new WhatsAppError("WhatsApp only allows an approved template until they write back (or 24 hours after their last message). Pick a template to send.", 409);
    }
    if (input.file) {
      const f = input.file;
      if (f.size > MAX_MEDIA_BYTES) throw new WhatsAppError("Attachments can be 4 MB at most.", 413);
      const mime = f.type || "application/octet-stream";
      const form = new FormData();
      form.append("messaging_product", "whatsapp");
      form.append("type", mime);
      form.append("file", f, f.name);
      const up = await graph<{ id?: string }>(c, `/${encodeURIComponent(c.phoneNumberId)}/media`, { method: "POST", body: form });
      if (!up.id) throw new WhatsAppError("WhatsApp didn't take the attachment.", 502);
      const kind = mediaKind(mime);
      media = { id: up.id, mime, name: f.name };
      type = kind;
      payload = { type: kind, [kind]: { id: up.id, ...(kind === "document" ? { filename: f.name } : {}), ...(text && kind !== "audio" ? { caption: text } : {}) } };
    } else {
      if (!text) throw new WhatsAppError("Write a message first.");
      if (text.length > 4096) throw new WhatsAppError("WhatsApp messages can be 4,096 characters at most.");
      payload = { type: "text", text: { body: text, preview_url: true } };
    }
  }

  const res = await graph<{ messages?: Array<{ id?: string }> }>(c, `/${encodeURIComponent(c.phoneNumberId)}/messages`, {
    method: "POST",
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to, ...payload }),
  });
  const { data, error } = await db().from("whatsapp_messages").insert({
    account_id: actor.accountId,
    integration_id: c.row.id,
    wa_message_id: res.messages?.[0]?.id ?? null,
    wa_id: to,
    direction: "out",
    type,
    body,
    media_id: media?.id ?? null,
    media_mime: media?.mime ?? null,
    media_name: media?.name ?? null,
    status: "accepted",
    sent_by_email: actor.email,
    sent_by_name: actor.name,
  }).select("*").single();
  if (error) throw new WhatsAppError(`Sent, but couldn't be saved here: ${error.message}`, 500);
  return toMessage(data as Row);
}

export interface WaTemplate { name: string; language: string; category: string; body: string; params: number }

/** The account's approved templates, for starting a conversation. */
export async function listTemplates(accountId: string): Promise<WaTemplate[]> {
  const c = await connectionFor(accountId);
  if (!c) throw new WhatsAppError("WhatsApp isn't connected.", 409);
  if (!c.wabaId) throw new WhatsAppError("Add the WhatsApp Business Account ID in Integrations to use templates.", 409);
  const res = await graph<{ data?: Array<{ name?: string; language?: string; status?: string; category?: string; components?: Array<{ type?: string; text?: string }> }> }>(
    c, `/${encodeURIComponent(c.wabaId)}/message_templates?fields=name,language,status,category,components&limit=200`);
  return (res.data ?? []).filter((t) => t.status === "APPROVED").map((t) => {
    const body = t.components?.find((x) => x.type === "BODY")?.text ?? "";
    return { name: str(t.name), language: str(t.language), category: str(t.category), body, params: new Set(body.match(/\{\{\d+\}\}/g) ?? []).size };
  });
}

/** An attachment's bytes, for the page; only for a message in this account. */
export async function mediaFor(accountId: string, messageId: number): Promise<{ body: ReadableStream<Uint8Array>; mime: string; name: string }> {
  const { data } = await db().from("whatsapp_messages").select("media_id, media_mime, media_name").eq("account_id", accountId).eq("id", messageId).maybeSingle();
  if (!data?.media_id) throw new WhatsAppError("No such attachment.", 404);
  const c = await connectionFor(accountId);
  if (!c) throw new WhatsAppError("WhatsApp isn't connected.", 409);
  const meta = await graph<{ url?: string; mime_type?: string }>(c, `/${encodeURIComponent(String(data.media_id))}`);
  if (!meta.url) throw new WhatsAppError("WhatsApp no longer has that attachment (they're kept 30 days).", 410);
  const res = await fetch(meta.url, { headers: { Authorization: `Bearer ${c.token}` }, cache: "no-store" });
  if (!res.ok || !res.body) throw new WhatsAppError("Couldn't fetch the attachment.", 502);
  return { body: res.body, mime: meta.mime_type || String(data.media_mime ?? "application/octet-stream"), name: String(data.media_name ?? "attachment") };
}

// ── As Messages conversations ────────────────────────────────────────────

/** A WhatsApp thread's id in Messages; namespaced so it can't meet a RingLogix session id. */
export const waSessionId = (waId: string) => `wa:${waId}`;
export const waIdOf = (sessionId: string) => (sessionId.startsWith("wa:") ? sessionId.slice(3).replace(/\D/g, "") : "");

const PREVIEW: Record<string, string> = { image: "Photo", video: "Video", audio: "Voice message", document: "Document", sticker: "Sticker", location: "Location" };

/** The account's WhatsApp threads, shaped like text conversations for the shared inbox. */
export async function waConversations(accountId: string, domain: string): Promise<SmsConversation[]> {
  const threads = await listThreads(accountId);
  return threads.map((t) => {
    const replyUntil = t.lastInboundAt ? Date.parse(t.lastInboundAt) + WINDOW_MS : 0;
    return {
      sessionId: waSessionId(t.waId),
      user: "",
      domain,
      remote: t.waId,
      remoteNumbers: [t.waId],
      isGroup: false,
      remoteExtension: "",
      ourNumber: "",
      lastMessage: t.lastBody || PREVIEW[t.lastType] || (t.lastType === "template" ? "Template" : ""),
      theirTurn: t.lastDirection === "in",
      lastAt: Date.parse(t.lastAt) || 0,
      unread: t.unread > 0,
      muted: false,
      name: "",
      hasMedia: Boolean(PREVIEW[t.lastType]) && !t.lastBody,
      channel: "whatsapp" as const,
      waName: t.name,
      waReplyUntil: replyUntil > Date.now() ? replyUntil : 0,
    };
  });
}

/** One thread's messages, shaped like text messages. */
export async function waThreadAsSms(accountId: string, waId: string): Promise<SmsMessage[]> {
  const rows = await threadMessages(accountId, waId);
  return rows.map((m) => ({
    id: String(m.id),
    at: Date.parse(m.at) || 0,
    direction: m.direction,
    from: m.direction === "in" ? m.waId : "",
    to: m.direction === "in" ? "" : m.waId,
    fromExtension: "",
    fromName: m.direction === "out" ? m.sentBy ?? "" : "",
    text: m.body,
    status: m.status,
    mediaType: m.mediaMime ?? "",
    mediaSize: 0,
    hasMedia: Boolean(m.mediaId),
    sentFromErp: m.direction === "out",
    waType: m.type,
    error: m.error ?? undefined,
  }));
}

/** Unread WhatsApp threads, for the badge. */
export async function waUnreadSessions(accountId: string): Promise<string[]> {
  const { data, error } = await db().from("whatsapp_messages").select("wa_id").eq("account_id", accountId).eq("direction", "in").eq("status", "received").limit(5000);
  if (error) return [];
  return [...new Set((data ?? []).map((r) => waSessionId(String(r.wa_id))))];
}

// ── Incoming: Meta's webhook ─────────────────────────────────────────────

/** A message's text for the thread, whatever kind it is. */
function textOf(m: Row): { type: string; body: string; mediaId: string | null; mime: string | null; name: string | null } {
  const type = str(m.type) || "text";
  const part = (m[type] ?? {}) as Row;
  switch (type) {
    case "text": return { type, body: str((m.text as Row)?.body), mediaId: null, mime: null, name: null };
    case "image": case "video": case "audio": case "sticker": case "document":
      return { type, body: str(part.caption), mediaId: str(part.id) || null, mime: str(part.mime_type) || null, name: str(part.filename) || null };
    case "location": return { type, body: [str(part.name), str(part.address), part.latitude !== undefined ? `${part.latitude}, ${part.longitude}` : ""].filter(Boolean).join(" · "), mediaId: null, mime: null, name: null };
    case "button": return { type, body: str(part.text), mediaId: null, mime: null, name: null };
    case "interactive": {
      const r = (part.button_reply ?? part.list_reply ?? {}) as Row;
      return { type, body: str(r.title), mediaId: null, mime: null, name: null };
    }
    case "contacts": return { type, body: "Shared a contact", mediaId: null, mime: null, name: null };
    case "reaction": return { type, body: `Reacted ${str(part.emoji)}`, mediaId: null, mime: null, name: null };
    default: return { type, body: `(${type} message)`, mediaId: null, mime: null, name: null };
  }
}

const STATUS_RANK: Record<string, number> = { accepted: 0, sent: 1, delivered: 2, read: 3, failed: 4 };

/** Stores what one webhook post carries: new messages and delivery updates. */
export async function takeWebhook(c: WaConnection, payload: Row): Promise<{ messages: number; statuses: number }> {
  let messages = 0, statuses = 0;
  const entries = (Array.isArray(payload.entry) ? payload.entry : []) as Row[];
  for (const entry of entries) {
    for (const change of (Array.isArray(entry.changes) ? entry.changes : []) as Row[]) {
      if (change.field !== "messages") continue;
      const value = (change.value ?? {}) as Row;
      const meta = (value.metadata ?? {}) as Row;
      // A post for a different number on the same Meta app isn't ours.
      if (c.phoneNumberId && str(meta.phone_number_id) && str(meta.phone_number_id) !== c.phoneNumberId) continue;
      const names = new Map(((value.contacts ?? []) as Row[]).map((x) => [str(x.wa_id), str((x.profile as Row)?.name)]));

      for (const m of (value.messages ?? []) as Row[]) {
        const t = textOf(m);
        const waId = str(m.from);
        const { error } = await db().from("whatsapp_messages").upsert({
          account_id: c.row.account_id,
          integration_id: c.row.id,
          wa_message_id: str(m.id),
          wa_id: waId,
          contact_name: names.get(waId) ?? "",
          direction: "in",
          type: t.type,
          body: t.body,
          media_id: t.mediaId,
          media_mime: t.mime,
          media_name: t.name,
          status: "received",
          created_at: new Date(Number(m.timestamp) * 1000 || Date.now()).toISOString(),
        }, { onConflict: "wa_message_id", ignoreDuplicates: true });
        if (error) throw new Error(error.message);
        messages++;
      }

      for (const s of (value.statuses ?? []) as Row[]) {
        const id = str(s.id);
        const status = str(s.status);
        if (!id || !(status in STATUS_RANK)) continue;
        const { data: row } = await db().from("whatsapp_messages").select("id, status").eq("account_id", c.row.account_id).eq("wa_message_id", id).maybeSingle();
        if (!row) continue;
        // Updates can arrive out of order; never step back from read to delivered.
        if (status !== "failed" && (STATUS_RANK[String(row.status)] ?? 0) >= STATUS_RANK[status]) continue;
        const err = ((s.errors ?? []) as Row[])[0];
        await db().from("whatsapp_messages").update({
          status,
          error: err ? str((err.error_data as Row)?.details) || str(err.title) || str(err.message) : null,
          updated_at: new Date().toISOString(),
        }).eq("id", row.id);
        statuses++;
      }
    }
  }
  return { messages, statuses };
}
