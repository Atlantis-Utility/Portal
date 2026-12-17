import "server-only";
import { cookies } from "next/headers";
import { delegatedToken, graph, GraphError, type GraphClaims } from "./microsoft/graph";
import { currentLogin, linkMicrosoft } from "./microsoft/link";
import type { SmsConversation, SmsMessage } from "./ringlogix-messages";

/**
 * Microsoft Teams chats in Messages: each person's own one-to-one, group
 * and meeting chats, read and answered as them (delegated Chat.ReadWrite),
 * through the Microsoft sign-in they already use here. Nothing is stored:
 * every list and thread is read from Microsoft as it's asked for, so a chat
 * is only ever seen by the person it belongs to.
 *
 * Team *channels* aren't here: reading those needs a tenant-wide permission
 * an administrator grants (ChannelMessage.Read.All), which every Atlantis
 * user would then hold. Chats need nothing beyond each person's own consent.
 *
 * Conversations carry session id `teams:<chat id>`, so notes, tags and
 * tasks attach to them like any other conversation.
 */

export const TEAMS_SCOPE = "Chat.ReadWrite";
export const TEAMS_PREFIX = "teams:";

export const teamsChatIdOf = (sessionId: string) => (sessionId.startsWith(TEAMS_PREFIX) ? sessionId.slice(TEAMS_PREFIX.length) : "");
const sessionOf = (chatId: string) => TEAMS_PREFIX + chatId;
const validChatId = (id: string) => /^[\w:@.\-]{8,300}$/.test(id);

export class TeamsError extends Error {
  /** "connect": they need to sign in with Microsoft (again) to allow Teams. */
  constructor(message: string, public status = 400, public code = "") {
    super(message);
  }
}

export interface TeamsMe { token: string; me: GraphClaims }

/**
 * The person's Teams access. Refused unless the Microsoft account in the
 * cookie is the one linked to this login (lib/microsoft/link.ts), so nobody
 * ever reads someone else's chats on a shared computer. A login with no
 * link yet is accepted when the Microsoft account's address is theirs, and
 * linked from then on.
 */
export async function teamsFor(viewerEmail: string): Promise<TeamsMe> {
  const refresh = (await cookies()).get("outlook_refresh")?.value;
  const got = await delegatedToken(refresh, TEAMS_SCOPE);
  if (!got.ok) {
    if (got.reason === "not_configured") throw new TeamsError("Microsoft isn't set up on this server.", 503);
    throw new TeamsError(
      got.reason === "consent"
        ? "Teams needs your OK once: connect it with your Microsoft account."
        : "Connect Teams with your Microsoft account to see your chats here.",
      409, "connect",
    );
  }
  const login = await currentLogin();
  if (!login) throw new TeamsError("Sign in first.", 401);
  if (login.msOid) {
    if (login.msOid !== got.claims.oid) {
      throw new TeamsError("This browser is connected to a different Microsoft account than yours. Connect Teams again with your own.", 409, "connect");
    }
  } else {
    const viewer = viewerEmail.trim().toLowerCase();
    if (!viewer || !got.claims.emails.includes(viewer)) {
      throw new TeamsError("Connect Teams with your own Microsoft account to see your chats here.", 409, "connect");
    }
    await linkMicrosoft(login.uid, got.claims.oid);
  }
  return { token: got.token, me: got.claims };
}

// ── Shapes ───────────────────────────────────────────────────────────────

interface GraphUserRef { id?: string; displayName?: string | null }
interface GraphBody { contentType?: string; content?: string }
interface GraphMember { userId?: string; displayName?: string | null; email?: string | null }
interface GraphChat {
  id: string;
  topic?: string | null;
  chatType?: "oneOnOne" | "group" | "meeting" | string;
  lastUpdatedDateTime?: string;
  viewpoint?: { isHidden?: boolean; lastMessageReadDateTime?: string | null } | null;
  members?: GraphMember[];
  lastMessagePreview?: {
    createdDateTime?: string;
    isDeleted?: boolean;
    messageType?: string;
    body?: GraphBody;
    from?: { user?: GraphUserRef | null; application?: GraphUserRef | null } | null;
  } | null;
}
interface GraphMessage {
  id: string;
  messageType?: string;
  createdDateTime?: string;
  deletedDateTime?: string | null;
  from?: { user?: GraphUserRef | null; application?: GraphUserRef | null } | null;
  body?: GraphBody;
  attachments?: Array<{ name?: string | null; contentType?: string }>;
}

/** Teams sends HTML; Messages shows text. */
export function teamsText(body: GraphBody | undefined): string {
  const raw = body?.content ?? "";
  if ((body?.contentType ?? "").toLowerCase() !== "html") return raw.trim();
  return raw
    .replace(/<img[^>]*>/gi, "[Image]")
    .replace(/<attachment[^>]*><\/attachment>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function chatName(c: GraphChat, me: string): string {
  if (c.topic?.trim()) return c.topic.trim();
  const others = (c.members ?? []).filter((m) => m.userId !== me).map((m) => m.displayName?.trim()).filter(Boolean) as string[];
  if (!others.length) return "Teams chat";
  return others.length <= 3 ? others.join(", ") : `${others.slice(0, 3).join(", ")} +${others.length - 3}`;
}

// ── Chats ────────────────────────────────────────────────────────────────

/** The person's chats with something in them, newest first, shaped like conversations. */
export async function teamsConversations(t: TeamsMe, domain: string): Promise<SmsConversation[]> {
  const res = await graph<{ value?: GraphChat[] }>(
    t.token,
    "/me/chats?$expand=members,lastMessagePreview&$orderby=lastMessagePreview/createdDateTime%20desc&$top=50",
  );
  const out: SmsConversation[] = [];
  for (const c of res.value ?? []) {
    const p = c.lastMessagePreview;
    if (!p?.createdDateTime || c.viewpoint?.isHidden) continue;
    const fromId = p.from?.user?.id ?? "";
    const mine = fromId === t.me.oid;
    const at = Date.parse(p.createdDateTime) || 0;
    const readAt = Date.parse(c.viewpoint?.lastMessageReadDateTime ?? "") || 0;
    const text = p.isDeleted ? "This message was deleted." : teamsText(p.body);
    const sender = !mine && c.chatType !== "oneOnOne" ? (p.from?.user?.displayName ?? "").split(" ")[0] : "";
    const members = (c.members ?? []).filter((m) => m.userId !== t.me.oid);
    out.push({
      sessionId: sessionOf(c.id),
      user: "",
      domain,
      remote: "",
      remoteNumbers: [],
      isGroup: c.chatType !== "oneOnOne",
      remoteExtension: "",
      ourNumber: "",
      lastMessage: (sender && text ? `${sender}: ${text}` : text) || (p.messageType === "message" ? "Attachment" : "Teams update"),
      theirTurn: !mine,
      lastAt: at,
      unread: !mine && at > readAt,
      muted: false,
      name: chatName(c, t.me.oid),
      hasMedia: false,
      channel: "teams",
      teamsMembers: members.map((m) => m.displayName ?? m.email ?? "").filter(Boolean) as string[],
    });
  }
  return out;
}

/** One chat's messages, oldest first, shaped like text messages. */
export async function teamsThread(t: TeamsMe, chatId: string): Promise<SmsMessage[]> {
  if (!validChatId(chatId)) throw new TeamsError("No such conversation.", 404);
  const res = await graph<{ value?: GraphMessage[] }>(t.token, `/chats/${encodeURIComponent(chatId)}/messages?$top=50&$orderby=createdDateTime%20desc`);
  return (res.value ?? [])
    .filter((m) => m.messageType === "message" && !m.deletedDateTime)
    .map((m): SmsMessage => {
      const mine = m.from?.user?.id === t.me.oid;
      const files = (m.attachments ?? []).filter((a) => a.name).map((a) => `[File: ${a.name}]`);
      const text = [teamsText(m.body), ...files].filter(Boolean).join("\n");
      return {
        id: m.id,
        at: Date.parse(m.createdDateTime ?? "") || 0,
        direction: mine ? "out" : "in",
        from: "",
        to: "",
        fromExtension: "",
        fromName: mine ? t.me.name : (m.from?.user?.displayName ?? m.from?.application?.displayName ?? ""),
        text,
        status: "",
        mediaType: "",
        mediaSize: 0,
        hasMedia: false,
        sentFromErp: mine,
      };
    })
    .reverse();
}

export async function teamsSend(t: TeamsMe, chatId: string, text: string): Promise<void> {
  if (!validChatId(chatId)) throw new TeamsError("No such conversation.", 404);
  const content = text.trim();
  if (!content) throw new TeamsError("Write a message first.");
  if (content.length > 20000) throw new TeamsError("That's too long for one Teams message.");
  await graph(t.token, `/chats/${encodeURIComponent(chatId)}/messages`, {
    method: "POST",
    body: JSON.stringify({ body: { contentType: "text", content } }),
  });
}

/** Read or unread, in Teams itself as well as here. */
export async function teamsMarkRead(t: TeamsMe, chatId: string, read: boolean): Promise<void> {
  if (!validChatId(chatId)) throw new TeamsError("No such conversation.", 404);
  const user = { id: t.me.oid, tenantId: t.me.tid };
  if (read) {
    await graph(t.token, `/chats/${encodeURIComponent(chatId)}/markChatReadForUser`, { method: "POST", body: JSON.stringify({ user }) });
  } else {
    // Unread from their latest message on.
    const latest = await graph<{ value?: GraphMessage[] }>(t.token, `/chats/${encodeURIComponent(chatId)}/messages?$top=1&$orderby=createdDateTime%20desc`);
    const at = latest.value?.[0]?.createdDateTime;
    const before = at ? new Date(Date.parse(at) - 1000).toISOString() : new Date(Date.now() - 60_000).toISOString();
    await graph(t.token, `/chats/${encodeURIComponent(chatId)}/markChatUnreadForUser`, {
      method: "POST",
      body: JSON.stringify({ user, lastMessageReadDateTime: before }),
    });
  }
}

/**
 * A one-to-one chat with a colleague, by their work email. Teams answers
 * with the existing chat when there already is one.
 */
export async function teamsStartChat(t: TeamsMe, email: string): Promise<string> {
  const to = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new TeamsError("Enter their work email.");
  if (to === t.me.email) throw new TeamsError("That's you.");
  const bind = (who: string) => ({
    "@odata.type": "#microsoft.graph.aadUserConversationMember",
    roles: ["owner"],
    "user@odata.bind": `https://graph.microsoft.com/v1.0/users('${who.replace(/'/g, "''")}')`,
  });
  try {
    const chat = await graph<{ id?: string }>(t.token, "/chats", {
      method: "POST",
      body: JSON.stringify({ chatType: "oneOnOne", members: [bind(t.me.oid), bind(to)] }),
    });
    if (!chat.id) throw new TeamsError("Teams didn't start the chat.", 502);
    return sessionOf(chat.id);
  } catch (err) {
    if (err instanceof GraphError && (err.status === 404 || err.status === 400)) {
      throw new TeamsError(`Teams doesn't know ${to}. Use their Microsoft 365 work email.`, 400);
    }
    throw err;
  }
}
