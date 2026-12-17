"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { saveContact } from "@/lib/contact-save";
import Select from "@/components/ui/Select";
import {
  MessageSquare, RefreshCw, AlertCircle, BellOff,
  Send, Check, CheckCheck, MailOpen, Mail, PanelRight, Search, Tag as TagIcon, Paperclip,
  Inbox, Phone, UserPlus, ExternalLink, ChevronLeft, PenSquare, X, Pencil, Trash2, ListPlus, Mic, Square,
} from "lucide-react";
import { useDictation } from "@/lib/use-dictation";
import { formatPhone } from "@/lib/utils";
import { useToast } from "@/lib/toast";
import { useConfirm } from "@/lib/confirm";
import ShareContact, { sharePendingKey, readPendingShare } from "@/components/messages/ShareContact";
import { useAuth } from "@/lib/auth-context";
import {
  listThreadAnnotations, saveThreadAnnotation, type ThreadAnnotation,
} from "@/lib/db/message-threads";
import { useMessageTags } from "@/lib/use-message-tags";
import { ManageTagsButton } from "@/components/messages/ManageTags";
import Avatar from "@/components/messages/Avatar";
import CallLink from "@/components/phone/CallLink";
import AddTaskDrawer from "@/components/tasks/AddTaskDrawer";
import { addTask } from "@/lib/db/tasks";
import { syncConversationTask } from "@/lib/conversation-tasks";
import ScheduledMessages, { type SchedulePrefill } from "@/components/messages/ScheduledMessages";
import AccessSection from "@/components/messages/AccessSection";
import WhatsAppTemplate from "@/components/messages/WhatsAppTemplate";
import Header from "@/components/layout/Header";
import { SCHEDULE_OPTION } from "@/lib/workflows/types";
import { CalendarClock, Lock, Loader2 } from "lucide-react";
import { setUnreadMessages } from "@/lib/unread-messages";

interface InboxCache {
  conversations: SmsConversation[];
  names: Record<string, string>;
  contacts: Record<string, { name: string; company: string }>;
  senders: Array<{ number: string; user: string }>;
  /** Our numbers' names in the phone system, ten digits -> "Main". */
  numberLabels?: Record<string, string>;
}
const INBOX_CACHE = "sc:inbox-v1";

function readInboxCache(): InboxCache | null {
  try {
    const raw = sessionStorage.getItem(INBOX_CACHE);
    const data = raw ? (JSON.parse(raw) as InboxCache) : null;
    return data && Array.isArray(data.conversations) ? data : null;
  } catch {
    return null;
  }
}

function writeInboxCache(data: Partial<InboxCache>) {
  try {
    sessionStorage.setItem(INBOX_CACHE, JSON.stringify({
      conversations: data.conversations ?? [], names: data.names ?? {},
      contacts: data.contacts ?? {}, senders: data.senders ?? [],
      numberLabels: data.numberLabels ?? {},
    }));
  } catch {
    // Full or blocked storage only costs the instant paint next time.
  }
}
import type { SmsConversation, SmsMessage } from "@/lib/ringlogix-messages";

type ViewState = "loading" | "unconfigured" | "denied" | "error" | "ok";
type Filter = "all" | "unread" | "tagged";

/** "3:27 PM" today, "Nov 18" this year, "Nov 18, 2025" before that. */
function shortTime(ms: number) {
  if (!ms) return "";
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });
  }
  return d.toLocaleDateString("en-US", {
    month: "short", day: "numeric",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

function fullTime(ms: number) {
  if (!ms) return "";
  return new Date(ms).toLocaleString("en-US", {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  });
}

/**
 * Turns the URLs in a message into links.
 *
 * Customers send tracking links, portal links, addresses. Rendering them
 * as dead text means copying by hand out of a bubble - and these are
 * plain strings from strangers, so they are matched and rebuilt rather
 * than interpreted: no markup from a text ever reaches the page.
 */
function withLinks(text: string) {
  const parts = text.split(/(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi);
  return parts.map((part, i) => {
    if (!/^(https?:\/\/|www\.)/i.test(part)) return part;
    const href = part.startsWith("www.") ? `https://${part}` : part;
    return (
      <a
        key={i}
        href={href}
        target="_blank"
        rel="noopener noreferrer nofollow"
        className="underline underline-offset-2 text-brand hover:text-brand"
      >
        {part}
      </a>
    );
  });
}

/** "22 KB", "1.4 MB" - a size nobody has to divide in their head. */
function fileSize(bytes: number) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** What the server accepts (it checks again), and what phones can take. */
const ATTACH_ACCEPT = "image/*,video/mp4,video/3gpp,video/quicktime,audio/*,application/pdf,text/vcard,.vcf";
const ATTACH_MAX = 3.5 * 1024 * 1024;

/**
 * Shrinks a large photo before it goes anywhere.
 *
 * A phone camera's 4 MB JPEG is past what most carriers will deliver by
 * MMS; 1600 px on the long side at JPEG 0.82 is a few hundred KB and still
 * looks sharp on the phone receiving it. GIFs (they'd lose their motion),
 * small pictures and anything the browser can't draw are left alone.
 */
async function shrinkForMms(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp|bmp)$/.test(file.type) || file.size <= 900 * 1024) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.fillStyle = "#fff"; // a transparent PNG becomes JPEG on white, not black
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.82));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    return file;
  }
}

/** WhatsApp's green mark, beside a WhatsApp conversation. */
function WhatsAppMark() {
  return (
    <span data-tip="WhatsApp" aria-label="WhatsApp" className="shrink-0 inline-flex items-center justify-center w-3.5 h-3.5 rounded-full" style={{ background: "#25D366", color: "#fff" }}>
      <svg viewBox="0 0 24 24" className="w-2.5 h-2.5" fill="currentColor" aria-hidden="true">
        <path d="M12 3.2a8.8 8.8 0 0 0-7.6 13.2L3.2 20.8l4.5-1.2A8.8 8.8 0 1 0 12 3.2Zm4.3 12.3c-.2.5-1 1-1.5 1-.4.1-.9.1-1.5-.1-.3-.1-.8-.3-1.3-.5-2.3-1-3.8-3.3-3.9-3.5-.1-.2-.9-1.2-.9-2.3s.6-1.6.8-1.8c.2-.2.4-.3.6-.3h.4c.1 0 .3 0 .5.4l.7 1.6c.1.1.1.3 0 .4l-.2.4-.3.4c-.1.1-.2.2-.1.4.1.2.6 1 1.3 1.6.9.8 1.6 1 1.8 1.1.2.1.4.1.5-.1l.7-.9c.2-.2.3-.2.5-.1l1.5.7c.2.1.4.2.4.3.1.1.1.6-.1 1.1Z" />
      </svg>
    </span>
  );
}

/** Teams' purple mark, beside a Teams chat. */
function TeamsMark() {
  return (
    <span data-tip="Microsoft Teams" aria-label="Microsoft Teams" className="shrink-0 inline-flex items-center justify-center w-3.5 h-3.5 rounded-[3px] text-[8px] font-bold leading-none" style={{ background: "#5B5FC7", color: "#fff" }}>
      T
    </span>
  );
}

/** A colleague by name, a customer by company, anyone else by number. */
function partyName(
  c: SmsConversation,
  names: Record<string, string>,
  customer: string,
  contacts?: Record<string, { name: string; company: string }>,
): string {
  // Somebody took the trouble to name this one; nothing we can work out
  // beats that.
  if (c.name) return c.name;
  // A group is who is in it, not the first of them.
  if (c.isGroup && c.remoteNumbers.length > 1) {
    const each = c.remoteNumbers.map(
      (n) => contacts?.[n.slice(-10)]?.name || formatPhone(n) || n,
    );
    if (each.length <= 2) return each.join(" & ");
    return `${each.slice(0, 2).join(", ")} +${each.length - 2}`;
  }
  if (c.remoteExtension) {
    const known = names[c.remoteExtension];
    if (known) return known;
    // Some of our own users are numbers - the DIDs are in the subscriber
    // list - so an unnamed internal party still reads as a phone number
    // rather than as "Extension 18054833939".
    return /^\d{10,}$/.test(c.remoteExtension)
      ? formatPhone(c.remoteExtension) || c.remoteExtension
      : `Extension ${c.remoteExtension}`;
  }
  // WhatsApp gives the name on their profile; a saved contact still wins.
  if (customer || c.waName) return customer || c.waName || "";
  if (c.channel === "whatsapp" && !/^1?\d{10}$/.test(c.remote)) return `+${c.remote}`;
  return formatPhone(c.remote) || c.remote || "Unknown";
}

// ── The conversation ────────────────────────────────────────────────────

function Thread({
  conversation, customer, names, contacts, meExtension, meName, onSent, onSchedule,
}: {
  /** The contact book, ten digits -> name, for naming who wrote in a group. */
  contacts: Record<string, { name: string; company: string }>;
  /** Opens the scheduler aimed at this conversation. Absent without the grant. */
  onSchedule?: (draft: string) => void;
  conversation: SmsConversation;
  customer: string;
  names: Record<string, string>;
  meExtension: string;
  /** The signed-in person's own name, for saying "(you)". */
  meName: string;
  onSent: () => void;
}) {
  const toast = useToast();
  // A WhatsApp thread talks to the WhatsApp routes instead of RingLogix.
  const wa = conversation.channel === "whatsapp";
  // A Teams chat is the signed-in person's own, read and answered through Microsoft.
  const teams = conversation.channel === "teams";
  // WhatsApp allows free-form replies only within 24 hours of their last message.
  const waWindowOpen = wa && (conversation.waReplyUntil ?? 0) > 0;
  const [messages, setMessages] = useState<SmsMessage[]>([]);
  const [loading, setLoading] = useState(true);
  // A "New" line above what arrived since you last looked, the way a chat
  // app marks it: taken from whether the conversation was unread when it
  // opened (before opening it marks it read), and placed above the run of
  // incoming messages since our last reply. Fixed for as long as it's open.
  const [wasUnread] = useState(conversation.unread);
  const [newFrom, setNewFrom] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState("");
  // Starts with a contact chosen on the Contacts page to share here, if any.
  // Kept (for a few minutes) until it's sent, because the thread can mount
  // more than once while the conversation list settles.
  const [draft, setDraft] = useState(() => readPendingShare(conversation.sessionId));
  const [sending, setSending] = useState(false);
  // Talk instead of type: what's said lands in the box as text, to check and send.
  const dictation = useDictation({ value: draft, onChange: setDraft, onError: (m) => toast.error(m) });
  // A picture or file waiting to go with the next reply, with a preview URL
  // for pictures.
  const [attachment, setAttachment] = useState<{ file: File; preview: string } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // Messages sent from here that RingLogix hasn't listed back yet. Kept
  // apart from the server's own, or a poll two seconds after sending
  // would make the reply vanish and reappear.
  const pending = useRef<SmsMessage[]>([]);

  // No loading/error reset here: the parent keys <Thread> on sessionId, so
  // each conversation mounts fresh with loading already true.
  useEffect(() => {
    let alive = true;
    pending.current = [];

    const read = async (silent: boolean, attempt = 0) => {
      try {
        const params = new URLSearchParams({
          domain: conversation.domain,
          user: conversation.user,
          session: conversation.sessionId,
        });
        const res = await fetch(
          wa ? `/api/whatsapp/thread?session=${encodeURIComponent(conversation.sessionId)}`
          : teams ? `/api/teams/thread?session=${encodeURIComponent(conversation.sessionId)}`
          : `/api/ringlogix/messages/thread?${params}`,
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.message ?? data.error ?? "Couldn't open this conversation");
        if (!alive) return;
        const server: SmsMessage[] = data.messages ?? [];
        // A reply we are still waiting to see listed stays on screen until
        // the server's copy of it turns up, matched on its text.
        pending.current = pending.current.filter(
          (p) => !server.some(
            (m) => m.direction === "out" && m.text.trim() === p.text.trim() && m.hasMedia === p.hasMedia && m.at >= p.at - 120_000,
          ),
        );
        setMessages([...server, ...pending.current].sort((a, b) => a.at - b.at));
        setError("");
      } catch (e) {
        // A failed poll is not worth replacing a readable conversation
        // with an error; only the first read gets to do that - and even
        // then it asks twice. RingLogix hands back the occasional 500
        // with an activity id and no explanation, and it passes.
        if (!alive || silent) return;
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 800));
          if (alive) await read(false, 1);
          return;
        }
        setError(e instanceof Error ? e.message : "Couldn't open this conversation");
      } finally {
        if (alive && !silent) setLoading(false);
      }
    };

    read(false);

    // New texts arrive whenever the customer sends them, so the open
    // conversation asks again every few seconds - but only while the tab
    // is actually being looked at.
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") read(true);
    }, 8000);
    return () => { alive = false; clearInterval(timer); };
  }, [conversation.domain, conversation.user, conversation.sessionId, wa, teams]);

  // A conversation opens at its newest message, and follows along while
  // you are at the bottom - but never yanks you away from something you
  // have scrolled up to read.
  const count = messages.length;
  const wasAtBottom = useRef(true);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (loading) return;
    if (wasAtBottom.current) bottom.current?.scrollIntoView({ block: "end" });
  }, [loading, count]);

  async function attach(picked: File | null | undefined) {
    if (!picked) return;
    setPreparing(true);
    try {
      const file = await shrinkForMms(picked);
      if (file.size > ATTACH_MAX) {
        toast.error(`That file is ${fileSize(file.size)}; the limit is 3.5 MB.`);
        return;
      }
      if (attachment?.preview) URL.revokeObjectURL(attachment.preview);
      setAttachment({ file, preview: file.type.startsWith("image/") ? URL.createObjectURL(file) : "" });
    } finally {
      setPreparing(false);
    }
  }

  function clearAttachment() {
    if (attachment?.preview) URL.revokeObjectURL(attachment.preview);
    setAttachment(null);
  }

  async function send() {
    const text = draft.trim();
    if ((!text && !attachment) || sending || preparing) return;
    dictation.cancel();
    setSending(true);
    const sentFile = attachment;
    try {
      let res: Response;
      if (sentFile) {
        // A file goes as a form; the server still looks the destination up.
        const form = new FormData();
        form.append("sessionId", conversation.sessionId);
        form.append("user", conversation.user);
        form.append("text", text);
        form.append("file", sentFile.file);
        res = await fetch(wa ? "/api/whatsapp/send" : "/api/ringlogix/messages/send", { method: "POST", body: form });
      } else {
        res = await fetch(wa ? "/api/whatsapp/send" : teams ? "/api/teams/send" : "/api/ringlogix/messages/send", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: conversation.sessionId,
            user: conversation.user,
            domain: conversation.domain,
            text,
          }),
        });
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          data.message ?? data.error ?? (res.status === 413 ? "That file is too large to send." : "Couldn't send that"),
        );
      }
      setDraft("");
      try { sessionStorage.removeItem(sharePendingKey(conversation.sessionId)); } catch { /* nothing kept */ }
      // The preview URL now belongs to the echo below, until RingLogix lists
      // the real message.
      setAttachment(null);
      wasAtBottom.current = true;
      // Shown straight away rather than waiting for RingLogix to list it:
      // a reply that takes a minute to appear is a reply people send twice.
      const echo: SmsMessage = {
          id: `local-${Date.now()}`,
          at: Date.now(),
          direction: "out" as const,
          fromExtension: conversation.user,
          // Us, not the extension's owner: four people share this number
          // and the one who pressed send is the one reading this.
          fromName: meName || names[conversation.user] || "",
          sentFromErp: true,
          from: conversation.ourNumber,
          to: conversation.remote,
        text,
        status: "",
        mediaType: sentFile?.file.type ?? "",
        mediaSize: sentFile?.file.size ?? 0,
        hasMedia: Boolean(sentFile),
        localPreview: sentFile?.preview || undefined,
      };
      pending.current = [...pending.current, echo];
      setMessages((prev) => [...prev, echo]);
      onSent();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't send that");
    } finally {
      setSending(false);
    }
  }

  // A saved contact names them - in the avatar, the reply box and every
  // message - the same way the header and the details panel already do.
  const savedName = !conversation.isGroup
    ? contacts[(conversation.remoteNumbers[0] ?? conversation.remote ?? "").replace(/\D/g, "").slice(-10)]?.name
    : undefined;
  const them = savedName || partyName(conversation, names, customer);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget;
          wasAtBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className="flex-1 overflow-y-auto px-5 py-5 space-y-4 min-h-0"
      >
        {loading && (
          <div className="py-10 text-center"><RefreshCw className="w-5 h-5 animate-spin text-fg-subtle mx-auto" /></div>
        )}
        {error && !loading && (
          <div className="py-10 text-center">
            <AlertCircle className="w-5 h-5 text-ink-amber mx-auto mb-2" />
            <p className="text-xs text-fg-subtle">{error}</p>
          </div>
        )}
        {!loading && !error && messages.length === 0 && (
          <p className="py-10 text-center text-sm text-fg-muted">Nothing in this conversation yet.</p>
        )}

        {(() => {
          // Worked out once, when the messages first arrive.
          if (newFrom === undefined && !loading && messages.length > 0) {
            let first: string | null = null;
            if (wasUnread) {
              for (let i = messages.length - 1; i >= 0 && messages[i].direction !== "out"; i--) first = messages[i].id;
            }
            setNewFrom(first);
          }
          return null;
        })()}
        {messages.map((m) => {
          const mine = m.direction === "out";
          // Ours either because the ERP recorded us as the sender, or
          // because the message came from our own extension.
          const isMe =
            (m.sentFromErp && meName && m.fromName === meName) ||
            Boolean(m.fromExtension && meExtension && m.fromExtension === meExtension);
          // In a group, an incoming text is from one of its people, and each
          // message carries that person's number: name them by it (or by
          // the contact saved for it) rather than by the group's own name.
          const sender = teams
            ? (!mine && conversation.isGroup ? m.fromName : "")
            : !mine && !m.fromName && conversation.isGroup && m.from
              ? contacts[m.from.slice(-10)]?.name || formatPhone(m.from) || m.from
              : "";
          const who = m.fromName ? (isMe ? `${m.fromName} (you)` : m.fromName) : sender || them;
          return (
            <Fragment key={m.id}>
            {m.id === newFrom && (
              <div className="flex items-center gap-3 py-1" role="separator" aria-label="New messages">
                <span className="text-xs font-medium text-brand">New</span>
                <span className="h-px flex-1 bg-brand/30" />
              </div>
            )}
            <div className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
              {/* The circle sits on the bubble's bottom edge, the way a
                  chat reads, and the time sits under the bubble rather
                  than under the circle - both were floating before. */}
              <div className={`flex items-end gap-2 max-w-full ${mine ? "flex-row-reverse" : ""}`}>
                {/* Everyone keeps their own colour on both sides of the
                    thread; which side it sits on is what says whose it is. */}
                <Avatar name={who} />
                <div className="max-w-[min(34rem,calc(100%-2.5rem))] min-w-0">
                {/* Several people write in a group, so say which one. */}
                {sender && <p className="text-[11px] font-medium text-fg-muted mb-1 ml-1">{sender}</p>}
                <div
                  // Ours tinted, theirs neutral, both with the text dark
                  // enough to read for a long time. A solid accent bubble
                  // looks striking in a screenshot and tiring in a thread.
                  className={`rounded-xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    mine
                      ? "bg-tint-blue text-fg rounded-br-sm"
                      : "bg-surface-3 text-fg rounded-bl-sm"
                  }`}
                >
                  {m.hasMedia && (() => {
                    const src = (m.localPreview || m.id.startsWith("local-")) ? (m.localPreview ?? "")
                      : wa ? `/api/whatsapp/media?${new URLSearchParams({ session: conversation.sessionId, id: m.id })}`
                      : `/api/ringlogix/messages/media?${new URLSearchParams({
                      domain: conversation.domain,
                      user: conversation.user,
                      session: conversation.sessionId,
                      id: m.id,
                    })}`;
                    const isImage = m.mediaType.startsWith("image/");
                    // Just sent, and not a picture: there's nothing to open yet.
                    if (!src) {
                      return (
                        <span className="mb-1.5 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs bg-surface border border-line">
                          <Paperclip className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{m.mediaType || "Attachment"}{m.mediaSize ? ` · ${fileSize(m.mediaSize)}` : ""}</span>
                        </span>
                      );
                    }
                    return isImage ? (
                      <a href={src} target="_blank" rel="noopener noreferrer" className="block mb-1.5">
                        {/* Not next/image: the bytes come through our own
                            proxy and their dimensions are unknown here. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={src}
                          alt={m.text || "Attachment"}
                          loading="lazy"
                          className="rounded-lg max-h-72 w-auto bg-surface-3"
                          onError={(e) => {
                            // Gone (WhatsApp keeps media 30 days) or refused: say so instead of a broken picture.
                            const span = document.createElement("span");
                            span.className = "flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs bg-surface border border-line";
                            span.textContent = "Photo (couldn't be loaded)";
                            e.currentTarget.replaceWith(span);
                          }}
                        />
                      </a>
                    ) : (
                      <a
                        href={src}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mb-1.5 flex items-center gap-2 rounded-lg px-2.5 py-2 text-xs bg-surface hover:bg-surface-2 border border-line transition-colors"
                      >
                        <Paperclip className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          {m.mediaType || "Attachment"}
                          {m.mediaSize ? ` · ${fileSize(m.mediaSize)}` : ""}
                        </span>
                      </a>
                    );
                  })()}
                  {m.text
                    ? withLinks(m.text)
                    : !m.hasMedia && <span className="opacity-60 italic">no text</span>}
                </div>
                </div>
              </div>
              <p className={`mt-1 text-[11px] text-fg-subtle ${mine ? "mr-10" : "ml-10"}`}>
                {fullTime(m.at)}
                {wa && mine && !m.id.startsWith("local-") && (
                  m.status === "failed"
                    ? <span className="text-ink-rose"> · Not delivered{m.error ? `: ${m.error}` : ""}</span>
                    : <span className={m.status === "read" ? "text-ink-blue" : ""}> · {m.status === "read" ? "Read" : m.status === "delivered" ? "Delivered" : m.status === "sent" ? "Sent" : "Sending"}</span>
                )}
              </p>
            </div>
            </Fragment>
          );
        })}
        <div ref={bottom} />
      </div>

      {/* Replies go back into this conversation, to the number already on
          it - the route looks the destination up rather than trusting the
          browser, so nothing here can text a stranger. */}
      <div className="border-t border-line p-3 shrink-0">
        {wa && !waWindowOpen ? (
          <div className="space-y-2">
            <p className="text-[12px] text-fg-muted">
              WhatsApp only allows an approved template until {them} writes back (free replies are open for 24 hours after their last message).
            </p>
            <WhatsAppTemplate compact sessionId={conversation.sessionId} onSent={() => { wasAtBottom.current = true; onSent(); }} />
          </div>
        ) : (<>
        {attachment && (
          <div className="mb-2 flex items-center gap-2.5 rounded-lg border border-line bg-surface-2 p-2 w-fit max-w-full">
            {attachment.preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={attachment.preview} alt="" className="w-12 h-12 rounded-lg object-cover bg-surface" />
            ) : (
              <span className="w-12 h-12 rounded-lg bg-surface border border-line flex items-center justify-center">
                <Paperclip className="w-4 h-4 text-fg-muted" />
              </span>
            )}
            <span className="min-w-0">
              <span className="block text-[13px] text-fg truncate max-w-56">{attachment.file.name}</span>
              <span className="block text-[11px] text-fg-subtle">{fileSize(attachment.file.size)} · {wa ? "sends on WhatsApp" : "sends as MMS"}</span>
            </span>
            <button
              onClick={clearAttachment}
              disabled={sending}
              data-tip="Remove"
              className="btn btn-ghost btn-sm btn-icon ml-1"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            ref={picker}
            type="file"
            accept={ATTACH_ACCEPT}
            className="hidden"
            onChange={(e) => { attach(e.target.files?.[0]); e.target.value = ""; }}
          />
          {!teams && (
            <button
              onClick={() => picker.current?.click()}
              disabled={sending || preparing}
              data-tip="Attach a picture or file"
              className="btn btn-secondary btn-icon shrink-0"
            >
              {preparing ? <RefreshCw className="animate-spin" /> : <Paperclip />}
            </button>
          )}
          <ShareContact sessionId={conversation.sessionId} label={conversation.name || formatPhone(conversation.remoteNumbers[0] ?? conversation.remote) || "this conversation"} disabled={sending} />
          <textarea
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends, Shift+Enter makes a new line - what every
              // messaging app does, and what fingers expect.
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); }
            }}
            onPaste={(e) => {
              // A pasted screenshot attaches, the way it does in a phone's
              // own messaging app.
              const pasted = teams ? undefined : Array.from(e.clipboardData.files).find((f) => f.type.startsWith("image/"));
              if (pasted) { e.preventDefault(); attach(pasted); }
            }}
            placeholder={dictation.listening ? "Listening… say your message" : attachment ? "Add a message (optional)…" : `Reply to ${them}…`}
            className="flex-1 resize-none text-sm text-fg placeholder:text-fg-subtle bg-surface-2 border border-line rounded-lg px-3 py-2 min-h-9 max-h-32 outline-none focus:border-brand focus:bg-input transition-colors"
          />
          {dictation.supported && (
            <button
              type="button"
              onClick={dictation.toggle}
              disabled={sending}
              aria-pressed={dictation.listening}
              data-tip={dictation.listening ? "Stop (what you said stays in the box)" : "Talk instead of typing"}
              className={`btn btn-icon shrink-0 ${dictation.listening ? "btn-danger" : "btn-secondary"}`}
            >
              {dictation.listening ? <Square className="fill-current" /> : <Mic />}
            </button>
          )}
          {onSchedule && !teams && (
            <button
              onClick={() => onSchedule(draft)}
              data-tip="Send later, or on a repeat"
              className="btn btn-secondary btn-icon shrink-0"
            >
              <CalendarClock />
            </button>
          )}
          <button
            onClick={send}
            disabled={(!draft.trim() && !attachment) || sending || preparing}
            data-tip="Send (Enter)"
            className="btn btn-brand btn-icon shrink-0"
          >
            {sending ? <RefreshCw className="animate-spin" /> : <Send />}
          </button>
        </div>
        <p className="text-[11px] text-fg-subtle mt-1.5 px-0.5">
          {teams
            ? "Microsoft Teams · sends as you"
            : wa
            ? `WhatsApp · free replies until ${new Date(conversation.waReplyUntil ?? 0).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}`
            : <>From extension {conversation.user || "—"}{conversation.ourNumber ? ` · ${formatPhone(conversation.ourNumber) || conversation.ourNumber}` : ""}</>}
        </p>
        </>)}
      </div>
    </div>
  );
}

/**
 * Puts a name to a number, in RingLogix's own contact book.
 *
 * Not in ours: a contact saved here is the one the phone system uses, so
 * the name shows up for everybody and in Teams as well, rather than being
 * a label that only exists on this page.
 */
function SaveContact({
  conversation, suggested, onSaved,
}: {
  conversation: SmsConversation;
  suggested: string;
  onSaved: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [company, setCompany] = useState(suggested);
  const [saving, setSaving] = useState(false);

  async function save() {
    if (!first.trim() && !last.trim()) {
      toast.error("A contact needs a name.");
      return;
    }
    setSaving(true);
    try {
      const saved = await saveContact(
        {
          // Saved on the extension that holds the conversation, which is
          // the one that will be looking at it again.
          user: conversation.user,
          first_name: first.trim(),
          last_name: last.trim(),
          company: company.trim(),
          cell_phone: conversation.remote,
        },
        confirm,
      );
      if (!saved.ok) {
        if (saved.canceled) return;
        throw new Error(saved.error ?? "Couldn't save that contact");
      }
      if (saved.replaced) toast.success("Contact replaced.");
      setOpen(false);
      setFirst(""); setLast("");
      onSaved();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save that contact");
    } finally {
      setSaving(false);
    }
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="btn btn-secondary btn-sm w-full border-dashed"
      >
        <UserPlus />
        Save as contact
      </button>
    );
  }

  const field = "input h-8";
  return (
    <div className="space-y-2 rounded-lg border border-line p-2.5">
      <div className="grid grid-cols-2 gap-2">
        <input className={field} placeholder="First name" value={first} onChange={(e) => setFirst(e.target.value)} autoFocus />
        <input className={field} placeholder="Last name" value={last} onChange={(e) => setLast(e.target.value)} />
      </div>
      <input className={field} placeholder="Company (optional)" value={company} onChange={(e) => setCompany(e.target.value)} />
      <p className="text-[11px] text-fg-subtle">
        Saved to the phone system against {formatPhone(conversation.remote) || conversation.remote}.
      </p>
      <div className="flex items-center gap-2">
        <button
          onClick={save}
          disabled={saving}
          className="btn btn-primary btn-sm flex-1"
        >
          {saving ? "Saving…" : "Save contact"}
        </button>
        <button
          onClick={() => setOpen(false)}
          className="btn btn-ghost btn-sm"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

/**
 * Texting somebody who has never texted us.
 *
 * Deliberately not part of the reply box. A reply takes its destination
 * from the conversation and cannot reach anybody new; this takes a number
 * a person typed, which is the one way a text from here reaches a
 * stranger. Hence the confirmation, and a server that checks the digits
 * and the sending number rather than trusting either.
 */
function NewMessage({
  senders, domain, suggestions, onClose, onSent, initialTo = "", whatsapp = false, teams = false,
}: {
  /** WhatsApp is connected, so a conversation can start there instead. */
  whatsapp?: boolean;
  /** The person's Teams is connected, so they can message a colleague there. */
  teams?: boolean;
  senders: Array<{ number: string; user: string }>;
  domain: string;
  /** Numbers we already know: from conversations and the contact book. */
  suggestions: Array<{ number: string; label: string; from: string; kind?: "number" | "extension" }>;
  onClose: () => void;
  onSent: (sessionId: string) => void;
  /** A number to start with, from a "Text" button elsewhere (?to=). */
  initialTo?: string;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [to, setTo] = useState(initialTo);
  const [from, setFrom] = useState(senders[0]?.number ?? "");
  const [text, setText] = useState("");
  const [groupName, setGroupName] = useState("");
  const [sending, setSending] = useState(false);
  const [channel, setChannel] = useState<"sms" | "whatsapp" | "teams">(senders.length === 0 && teams ? "teams" : "sms");

  // One number, or several separated by commas - which makes it a group.
  const parsed = to
    .split(/[,;]+/)
    .map((x) => x.replace(/\D/g, ""))
    .filter(Boolean)
    .map((x) => (x.length === 11 && x.startsWith("1") ? x.slice(1) : x));
  const asExtension = parsed.length === 1 && parsed[0].length >= 2 && parsed[0].length <= 6;
  const valid = asExtension || (parsed.length > 0 && parsed.every((x) => x.length === 10));
  const isGroup = parsed.length > 1;

  // Suggestions match the bit being typed, not the whole box - otherwise
  // adding a second number to a group would search for both at once.
  const [showList, setShowList] = useState(false);
  const segments = to.split(/[,;]/);
  const typing = (segments[segments.length - 1] ?? "").trim().toLowerCase();
  const typingDigits = typing.replace(/\D/g, "");
  // Not wrapped in useMemo: the React Compiler memoizes it, and could not
  // preserve a hand-written memo over these derived values.
  const already = parsed.slice(0, -1);
  const matches = !typing ? [] : suggestions
    .filter((x) => {
      const key = x.kind === "extension" ? x.number : x.number.slice(-10);
      if (already.includes(key)) return false;
      // A colleague can only be messaged on their own, so once there
      // is more than one recipient they stop being offered.
      if (x.kind === "extension" && segments.length > 1) return false;
      return typingDigits.length >= 2
        ? key.includes(typingDigits)
        : x.label.toLowerCase().includes(typing);
    })
    .slice(0, 6);

  /** Replaces the part being typed with a chosen number. */
  function choose(value: string, kind?: "number" | "extension") {
    const head = segments.slice(0, -1).map((x) => x.trim()).filter(Boolean);
    const shown = kind === "extension" ? value : formatPhone(value) || value;
    setTo([...head, shown].join(", "));
    setShowList(false);
  }

  async function send() {
    if (!valid || !text.trim() || sending) return;
    const pretty = parsed.map((n) => formatPhone(n) || n).join(", ");
    const ok = await confirm({
      title: isGroup ? `Text ${parsed.length} people?` : `Text ${pretty}?`,
      description:
        `This starts a ${isGroup ? "group " : ""}conversation with ${pretty} from ` +
        `${formatPhone(from) || from}. ${isGroup ? "They will all see each other's replies. " : ""}` +
        `Check the number${isGroup ? "s are" : " is"} right — nobody here has texted us before.`,
      confirmLabel: "Send text",
    });
    if (!ok) return;

    setSending(true);
    try {
      const res = await fetch("/api/ringlogix/messages/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          to: parsed.join(","),
          fromNumber: from,
          text: text.trim(),
          domain,
          // Only a group gets a name here; naming a one-to-one is done
          // from the conversation, where you can see who it is.
          name: isGroup ? groupName.trim() : "",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? data.error ?? "Couldn't send that");
      toast.success(
        data.joinedExisting
          ? `Added to the conversation already open with ${pretty}.`
          : isGroup
            ? `Started ${data.name ? `“${data.name}”` : "a group"} with ${parsed.length} people.`
            : `Texted ${pretty}.`,
      );
      onSent(data.sessionId ?? "");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't send that");
    } finally {
      setSending(false);
    }
  }

  const field = "input";
  // Which channel, when WhatsApp or Teams is connected too.
  const channelSwitch = (whatsapp || teams) && (
    <span className="segmented">
      <button type="button" className="segmented-item" aria-pressed={channel === "sms"} onClick={() => setChannel("sms")}>Text</button>
      {whatsapp && <button type="button" className="segmented-item" aria-pressed={channel === "whatsapp"} onClick={() => setChannel("whatsapp")}>WhatsApp</button>}
      {teams && <button type="button" className="segmented-item" aria-pressed={channel === "teams"} onClick={() => setChannel("teams")}>Teams</button>}
    </span>
  );

  // A Teams chat with a colleague, by their work email; Teams reuses an existing chat.
  async function sendTeams() {
    if (!to.trim() || !text.trim() || sending) return;
    setSending(true);
    try {
      const res = await fetch("/api/teams/new", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: to.trim(), text: text.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Couldn't send that");
      toast.success(`Sent on Teams to ${to.trim()}.`);
      onSent(data.sessionId ?? "");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't send that");
    } finally {
      setSending(false);
    }
  }

  if (teams && channel === "teams") {
    return (
      <div className="h-full min-h-0 flex flex-col">
        <header className="flex items-center justify-between gap-3 px-5 py-3 border-b border-line shrink-0">
          <p className="text-sm font-semibold text-fg">New message</p>
          <div className="flex items-center gap-2">
            {channelSwitch}
            <button onClick={onClose} className="btn btn-ghost btn-sm btn-icon" data-tip="Close"><X /></button>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto p-5 space-y-4 min-h-0">
          <div>
            <label className="field-label">Colleague&apos;s work email</label>
            <input className={field} type="email" placeholder="name@company.com" value={to} onChange={(e) => setTo(e.target.value)} autoFocus />
            <p className="text-[12px] text-fg-subtle mt-1.5">Anyone on Microsoft Teams in your organisation. If you already have a chat with them, this goes into it.</p>
          </div>
          <div>
            <label className="field-label">Message</label>
            <textarea
              className={`${field} min-h-28`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendTeams(); } }}
              placeholder="Write the message…"
            />
          </div>
          <div className="flex justify-end">
            <button onClick={sendTeams} disabled={!to.trim() || !text.trim() || sending} className="btn btn-primary">
              {sending ? <RefreshCw className="animate-spin" /> : <Send />}
              Send on Teams
            </button>
          </div>
        </div>
      </div>
    );
  }

  // WhatsApp only lets a business start a conversation with an approved template.
  if (whatsapp && channel === "whatsapp") {
    const waDigits = to.replace(/\D/g, "");
    const waTo = waDigits.length === 10 ? `1${waDigits}` : waDigits;
    const waValid = waTo.length >= 8 && waTo.length <= 15;
    return (
      <div className="h-full min-h-0 flex flex-col">
        <header className="flex items-center justify-between gap-3 px-5 py-3 border-b border-line shrink-0">
          <p className="text-sm font-semibold text-fg">New message</p>
          <div className="flex items-center gap-2">
            {channelSwitch}
            <button onClick={onClose} className="btn btn-ghost btn-sm btn-icon" data-tip="Close"><X /></button>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto p-5 space-y-4 min-h-0">
          <div>
            <label className="field-label">WhatsApp number</label>
            <input className={field} placeholder="+1 805 555 0123" value={to} onChange={(e) => setTo(e.target.value)} autoFocus inputMode="tel" />
            <p className="text-[12px] text-fg-subtle mt-1.5">With the country code. A 10-digit number is taken as US.</p>
          </div>
          <div>
            <label className="field-label">Template</label>
            <p className="text-[12px] text-fg-muted mb-2">
              WhatsApp lets a business start a conversation only with an approved template. Once they reply, you can write freely for 24 hours.
            </p>
            {waValid
              ? <WhatsAppTemplate to={waTo} onSent={(sessionId) => onSent(sessionId)} />
              : <p className="text-[13px] text-fg-subtle">Enter their number to pick a template.</p>}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 flex flex-col">
      <header className="flex items-center justify-between gap-3 px-5 py-3 border-b border-line shrink-0">
        <p className="text-sm font-semibold text-fg">New message</p>
        <div className="flex items-center gap-2">
          {channelSwitch}
          <button
            onClick={onClose}
            className="btn btn-ghost btn-sm btn-icon"
            data-tip="Close"
          >
            <X />
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-5 space-y-4 min-h-0">
        <div>
          <label className="field-label">To</label>
          <div className="relative">
            <input
              className={field}
              placeholder="Name or number"
              value={to}
              onChange={(e) => { setTo(e.target.value); setShowList(true); }}
              onFocus={() => setShowList(true)}
              autoFocus
            />
            {showList && matches.length > 0 && (
              <ul className="absolute z-20 left-0 right-0 mt-1 bg-surface border border-line rounded-lg shadow-lg overflow-hidden max-h-56 overflow-y-auto py-1">
                {matches.map((m) => (
                  <li key={`${m.number}-${m.from}`}>
                    <button
                      type="button"
                      onMouseDown={(e) => { e.preventDefault(); choose(m.number, m.kind); }}
                      className="w-full text-left px-3 py-2 hover:bg-surface-2 transition-colors flex items-center gap-2.5"
                    >
                      <Avatar name={m.label} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-fg truncate">{m.label}</span>
                        <span className="block text-[11px] text-fg-subtle tabular-nums">
                          {m.kind === "extension" ? `Ext ${m.number}` : formatPhone(m.number) || m.number} · {m.from}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {to.trim() !== "" && !valid && (
            <p className="text-xs text-ink-rose mt-1.5">
              Ten digits each, separated by commas — or one extension for a colleague.
            </p>
          )}
          {valid && asExtension && (
            <p className="text-xs text-ink-green mt-1.5">
              Extension {parsed[0]} · an internal chat, not a text
            </p>
          )}
          {valid && !asExtension && (
            <p className="text-xs text-ink-green mt-1.5">
              {parsed.map((n) => formatPhone(n) || n).join(", ")}
              {isGroup && ` · a group of ${parsed.length}`}
            </p>
          )}
          <p className="field-hint">
            Add more numbers, separated by commas, to start a group. A colleague&apos;s
            extension can only be messaged on its own.
          </p>
        </div>

        {isGroup && !asExtension && (
          <div>
            <label className="field-label">
              Group name <span className="text-fg-faint font-normal">optional</span>
            </label>
            <input
              className={field}
              placeholder="Salzer's — Friday install"
              maxLength={60}
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
            />
            <p className="field-hint">
              Everyone here sees it, in Teams too. You can change it later.
            </p>
          </div>
        )}

        <div className={asExtension ? "hidden" : ""}>
          <label className="field-label">From</label>
          {senders.length > 1 ? (
            <Select
              value={from}
              onChange={setFrom}
              options={senders.map((sdr) => ({ value: sdr.number, label: formatPhone(sdr.number) || sdr.number }))}
            />
          ) : (
            <p className="text-sm text-fg">{formatPhone(from) || from || "—"}</p>
          )}
        </div>

        <div>
          <label className="field-label">Message</label>
          <textarea
            className={`${field} resize-none`}
            rows={5}
            placeholder="Write the text…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>

        <button
          onClick={send}
          disabled={!valid || !text.trim() || sending || (!from && !asExtension)}
          className="btn btn-primary w-full"
        >
          {sending ? <RefreshCw className="animate-spin" /> : <Send />}
          Send
        </button>
      </div>
    </div>
  );
}

// ── Notes and tags: the part RingLogix has nowhere to put ───────────────

function Details({
  conversation, annotation, contact, contacts, customer, customerId, displayName,
  numberLabels = {}, meExtension, onSave, onContactSaved, canManageAccess = false, onAccessChanged,
}: {
  /** Administrators: show who can see this, and let them change it. */
  canManageAccess?: boolean;
  onAccessChanged?: () => void;
  /** The contact book, ten digits -> name, for naming a group's people. */
  contacts: Record<string, { name: string; company: string }>;
  conversation: SmsConversation;
  annotation: ThreadAnnotation | undefined;
  contact: { name: string; company: string } | undefined;
  customer: string;
  customerId: string;
  displayName: string;
  names: Record<string, string>;
  /** Our numbers' names in the phone system, ten digits -> "Main". */
  numberLabels?: Record<string, string>;
  /** The signed-in person's own extension, where we could work it out. */
  meExtension: string;
  onSave: (patch: { notes?: string; tags?: string[] }) => Promise<boolean>;
  onContactSaved: () => void;
}) {
  // null means "nothing typed yet, show what is stored". Holding the
  // stored value in state instead would snapshot it at mount - and the
  // annotations arrive a moment after the conversation does, so a note
  // somebody had already written rendered as an empty box. Deriving it
  // also keeps this clear of setting state from an effect, which the
  // React Compiler rules reject outright.
  const [typed, setTyped] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const stored = annotation?.notes ?? "";
  const notes = typed ?? stored;
  const tags = annotation?.tags ?? [];
  const tagSet = useMessageTags();

  async function commitNotes() {
    if (typed === null || typed === stored) return;
    setStatus("saving");
    const ok = await onSave({ notes: typed });
    setStatus(ok ? "saved" : "idle");
    // Back to showing what is stored, which is now what was typed.
    if (ok) setTyped(null);
  }

  async function toggleTag(key: string) {
    await onSave({ tags: tags.includes(key) ? tags.filter((t) => t !== key) : [...tags, key] });
  }

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      {/* Who this is, before anything about the conversation. */}
      <div className="px-5 pt-5 pb-4 border-b border-line-soft">
        <div className="flex items-start gap-3">
          <Avatar name={displayName} size="lg" />
          <div className="min-w-0 pt-1 flex-1">
            <p className="text-[15px] font-semibold text-fg leading-tight truncate">{displayName}</p>
            <p className="text-[11px] text-fg-subtle truncate mt-0.5">
              {/* When it has a name, say who it actually is underneath. */}
              {conversation.name
                ? (conversation.isGroup
                    ? `Group · ${conversation.remoteNumbers.length} people`
                    : formatPhone(conversation.remote) || contact?.company || customer || "Conversation")
                : contact?.company || customer || (conversation.remote ? "Not in your contacts" : "Internal")}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 mt-3.5">
          {conversation.remote && (
            <CallLink
              number={conversation.remote}
              name={displayName}
              className="btn btn-brand btn-sm flex-1"
            >
              <Phone /> Call
            </CallLink>
          )}
          {customerId && (
            <a
              href={`/customers/${customerId}`}
              data-tip="Open this customer"
              className="btn btn-secondary btn-sm flex-1"
            >
              <ExternalLink /> Customer
            </a>
          )}
        </div>
      </div>

      <Section title="Details">
        {conversation.isGroup && conversation.remoteNumbers.length > 1 ? (
          <Row label="People">
            <span className="flex flex-col items-end gap-0.5">
              {conversation.remoteNumbers.map((n) => {
                // A member saved as a contact reads as their name, with
                // the number under it.
                const who = contacts[n.slice(-10)]?.name;
                return (
                  <CallLink key={n} number={n} name={who ?? ""} className="flex flex-col items-end text-right hover:underline">
                    {who && <span className="text-fg font-medium">{who}</span>}
                    <span className={`tabular-nums ${who ? "text-[11px] text-fg-subtle" : "text-brand"}`}>{formatPhone(n) || n}</span>
                  </CallLink>
                );
              })}
            </span>
          </Row>
        ) : conversation.remote ? (
          <Row label="Phone">
            <CallLink number={conversation.remote} name={displayName} className="text-brand hover:underline tabular-nums">
              {formatPhone(conversation.remote) || conversation.remote}
            </CallLink>
          </Row>
        ) : null}
        {conversation.channel === "teams" && (
          <Row label="In this chat">{(conversation.teamsMembers ?? []).join(", ") || "—"}</Row>
        )}
        {contact?.company && <Row label="Company">{contact.company}</Row>}
        {customer && <Row label="Customer">{customer}</Row>}
        {/* Your own extension, and - separately - the one this
            conversation belongs to. They are usually different: a shared
            number lives on one extension and everybody answers it, so
            labelling that one "Extension" read as though it were yours. */}
        {conversation.channel === "teams" ? (
          <Row label="Where">Microsoft Teams · only you see your chats</Row>
        ) : (<>
        <Row label="Your extension">{meExtension || "not matched"}</Row>
        {/* The line it came in on, by the name the phone system gives that
            number ("Main" reads as "Main number"). Numbers without a name
            just show under "Our number". */}
        {(() => {
          const label = numberLabels[conversation.ourNumber.replace(/\D/g, "").slice(-10)];
          return label ? <Row label="Conversation on">{/^main$/i.test(label.trim()) ? "Main number" : label}</Row> : null;
        })()}
        </>)}
        {conversation.ourNumber && (
          <Row label="Our number">
            <span className="tabular-nums">{formatPhone(conversation.ourNumber) || conversation.ourNumber}</span>
          </Row>
        )}
        <Row label="Status">
          <span
            className={`badge ${
              conversation.unread ? "badge-blue" : "badge-green"
            }`}
          >
            {conversation.unread ? "Unread" : "Read"}
          </span>
        </Row>
        {!contact && conversation.remote && !conversation.isGroup && (
          <div className="pt-3">
            <SaveContact conversation={conversation} suggested={customer} onSaved={onContactSaved} />
          </div>
        )}
      </Section>

      {canManageAccess && conversation.channel !== "teams" && (
        <Section title="Who can see this">
          <AccessSection key={conversation.sessionId} sessionId={conversation.sessionId} onChanged={() => onAccessChanged?.()} />
        </Section>
      )}

      <Section title="Tags" aside={<ManageTagsButton className="btn btn-plain btn-sm -my-1 -mr-2.5 h-7 text-[12px]" />}>
        <div className="flex flex-wrap gap-1.5">
          {tagSet.tags.length === 0 && <span className="text-[12px] text-fg-subtle">No tags yet. Add some with Manage tags.</span>}
          {tagSet.tags.map((t) => {
            const on = tags.includes(t.key);
            return (
              <button
                key={t.key}
                onClick={() => toggleTag(t.key)}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  on ? t.className : "bg-surface text-fg-subtle border border-line hover:border-brand hover:text-brand"
                }`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${on ? t.dot : "bg-line-strong"}`} />
                {t.label}
              </button>
            );
          })}
        </div>
        <CreateTaskFromConversation
          name={displayName}
          number={conversation.remote}
          sessionId={conversation.sessionId}
          tags={tags}
        />
      </Section>

      <Section
        title="Notes"
        aside={
          status === "saving" ? <span className="text-[11px] text-fg-subtle">saving…</span>
          : status === "saved" ? (
            <span className="text-[11px] text-ink-green flex items-center gap-1">
              <Check className="w-3 h-3" /> saved
            </span>
          ) : null
        }
      >
        <textarea
          value={notes}
          onChange={(e) => { setTyped(e.target.value); setStatus("idle"); }}
          onBlur={commitNotes}
          rows={6}
          placeholder="What this is about, what was promised, who is handling it…"
          className="input resize-none"
        />
        <p className="field-hint">
          {annotation?.updatedBy
            ? `Saved when you click away. Last noted by ${annotation.updatedBy}.`
            : "Saved when you click away. Everyone here sees it."}
        </p>
      </Section>
    </div>
  );
}

/** A titled block, so the panel reads as sections rather than a list. */
function Section({
  title, aside, children,
}: {
  title: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="px-5 py-4 border-b border-line-soft last:border-0">
      <div className="flex items-center justify-between mb-2.5">
        <p className="text-xs font-medium text-fg-subtle">{title}</p>
        {aside}
      </div>
      {children}
    </div>
  );
}

/** Label on the left, value on the right - the shape a record reads in. */
/** The text with every match of q marked. */
function Highlight({ text, q }: { text: string; q: string }) {
  if (!q) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  const lower = text.toLowerCase();
  let i = 0;
  for (let at = lower.indexOf(q); at !== -1; at = lower.indexOf(q, at + q.length)) {
    if (at > i) parts.push(text.slice(i, at));
    parts.push(<mark key={at} className="bg-brand-tint text-brand-strong rounded-[3px] px-0.5">{text.slice(at, at + q.length)}</mark>);
    i = at + q.length;
  }
  parts.push(text.slice(i));
  return <>{parts}</>;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[5px]">
      <span className="text-[11px] text-fg-subtle shrink-0">{label}</span>
      <span className="text-[13px] font-medium text-fg truncate text-right">{children}</span>
    </div>
  );
}

// ── The page ────────────────────────────────────────────────────────────

export default function MessagesPage() {
  const { authUser } = useAuth();
  const tagSet = useMessageTags();
  const toast = useToast();
  const confirmAll = useConfirm();
  const [markingAll, setMarkingAll] = useState(false);
  // The last list this tab loaded, so coming back to Messages paints at
  // once and refreshes behind it instead of showing a spinner. Session
  // storage, not local: it holds customers' numbers and message previews,
  // and goes when the browser closes. AuthGuard means this never renders
  // on the server, so reading it during the first render is safe.
  const [cached] = useState(readInboxCache);
  const [state, setState] = useState<ViewState>(cached ? "ok" : "loading");
  const [smsConversations, setSmsConversations] = useState<SmsConversation[]>(cached?.conversations ?? []);
  // The signed-in person's own Teams chats, read separately so Teams being
  // slow or not connected never holds up the texts.
  const [teamsChats, setTeamsChats] = useState<SmsConversation[]>([]);
  const [teamsState, setTeamsState] = useState<"loading" | "ok" | "connect" | "error">("loading");
  const [teamsHidden, setTeamsHidden] = useState(() => {
    try { return localStorage.getItem("messages.teamsPromptHidden") === "1"; } catch { return false; }
  });
  const conversations = useMemo(
    () => [...smsConversations, ...teamsChats].sort((a, b) => b.lastAt - a.lastAt),
    [smsConversations, teamsChats],
  );
  const setConversations = useCallback((fn: (prev: SmsConversation[]) => SmsConversation[]) => {
    setSmsConversations(fn);
    setTeamsChats(fn);
  }, []);
  const [names, setNames] = useState<Record<string, string>>(cached?.names ?? {});
  const [contacts, setContacts] = useState<Record<string, { name: string; company: string }>>(cached?.contacts ?? {});
  const [annotations, setAnnotations] = useState<Record<string, ThreadAnnotation>>({});
  // `?session=` opens a conversation directly - the Inbox links here.
  const [linked] = useState(() =>
    typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("session") ?? "",
  );
  const [selected, setSelected] = useState(linked);
  // `?to=<number>` (the Text button on Contacts): their conversation if we
  // have one, otherwise a new message to them, decided once the list is in.
  const [linkedTo] = useState(() =>
    typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("to") ?? "").replace(/\D/g, ""),
  );
  const [toHandled, setToHandled] = useState(false);
  const [search, setSearch] = useState("");
  // Words found inside conversations (not only their latest message), from
  // /api/ringlogix/messages/search, for the query they were found for.
  const [contentHits, setContentHits] = useState<{ q: string; hits: Record<string, { snippet: string; at: number; count: number }>; partial: boolean }>({ q: "", hits: {}, partial: false });
  const searchQ = search.trim().toLowerCase();
  useEffect(() => {
    if (searchQ.length < 2) return;
    let live = true;
    // Typed, then paused: one request, not one per key.
    const t = setTimeout(() => {
      fetch(`/api/ringlogix/messages/search?q=${encodeURIComponent(searchQ)}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => { if (live && b) setContentHits({ q: searchQ, hits: b.hits ?? {}, partial: Boolean(b.partial) }); })
        .catch(() => { if (live) setContentHits({ q: searchQ, hits: {}, partial: false }); });
    }, 350);
    return () => { live = false; clearTimeout(t); };
  }, [searchQ]);
  // Read every thread once in the background, so the first search is quick.
  useEffect(() => { fetch("/api/ringlogix/messages/search?warm=1", { cache: "no-store" }).catch(() => {}); }, []);
  const hits = useMemo(() => (contentHits.q === searchQ ? contentHits.hits : {}), [contentHits, searchQ]);
  const searchingContent = searchQ.length >= 2 && contentHits.q !== searchQ;
  const [filter, setFilter] = useState<Filter>("all");
  const [showDetails, setShowDetails] = useState(true);
  // The scheduler, when open; prefill when it was opened from a thread.
  const [scheduling, setScheduling] = useState<{ prefill: SchedulePrefill | null } | null>(null);
  const canSchedule = Boolean(authUser?.pageOptions?.includes(SCHEDULE_OPTION));
  // Below lg there is no room for a third column, so the details take
  // over the conversation pane instead - with its own state, or opening
  // the rail on a desktop would hide the thread on a phone.
  const [mobileDetails, setMobileDetails] = useState(false);
  // Below md there is only room for one pane. Opening a conversation
  // moves to it; a back arrow returns.
  const [pane, setPane] = useState<"list" | "thread">(linked ? "thread" : "list");
  const [composing, setComposing] = useState(false);
  if (linkedTo && !toHandled && (conversations.length > 0 || state === "ok")) {
    setToHandled(true);
    const key = linkedTo.slice(-10);
    const existing = conversations.find((c) => !c.isGroup && c.channel !== "whatsapp" && (c.remoteNumbers[0] ?? c.remote).slice(-10) === key);
    if (existing) setSelected(existing.sessionId);
    else setComposing(true);
    setPane("thread");
  }
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [senders, setSenders] = useState<Array<{ number: string; user: string }>>(cached?.senders ?? []);
  const [numberLabels, setNumberLabels] = useState<Record<string, string>>(cached?.numberLabels ?? {});
  // Restricted conversations (only reported to administrators), for the lock
  // in the list, and whether I can change who sees a conversation.
  const [restricted, setRestricted] = useState<Set<string>>(() => new Set());
  const [canManageAccess, setCanManageAccess] = useState(false);
  const [whatsappOn, setWhatsappOn] = useState(false);
  const [error, setError] = useState("");

  // Doesn't raise the spinner itself: the first load starts with state
  // already "loading", and the Refresh and Retry buttons go through
  // reload(), which raises it before asking.
  // With a cached list showing, a failed first refresh keeps it rather than
  // replacing it with an error.
  const startedFromCache = useRef(cached !== null);
  const load = useCallback(async (silent = false) => {
    try {
      const res = await fetch("/api/ringlogix/messages");
      if (res.status === 503) { setState("unconfigured"); return; }
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 403) {
          setError(data.message ?? "The phone system won't let us read messages.");
          setState("denied");
          return;
        }
        throw new Error(data.error ?? `Request failed (${res.status})`);
      }
      setSmsConversations(data.conversations ?? []);
      setNames(data.names ?? {});
      setContacts(data.contacts ?? {});
      setSenders(data.senders ?? []);
      setNumberLabels(data.numberLabels ?? {});
      setRestricted(new Set<string>(data.restricted ?? []));
      setCanManageAccess(Boolean(data.isAdmin));
      setWhatsappOn(Boolean(data.whatsapp));
      setState("ok");
      setUnreadMessages(data.unread ?? 0);
      writeInboxCache(data);
    } catch (e) {
      if (silent) return;
      setError(e instanceof Error ? e.message : "Failed to load");
      setState("error");
    }
  }, []);

  useEffect(() => { load(startedFromCache.current); }, [load]);

  const loadTeams = useCallback(async () => {
    try {
      const res = await fetch("/api/teams/chats");
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === "connect") { setTeamsChats([]); setTeamsState("connect"); return; }
      if (!res.ok) { setTeamsState((s) => (s === "ok" ? s : "error")); return; }
      setTeamsChats(data.conversations ?? []);
      setTeamsState("ok");
    } catch {
      setTeamsState((s) => (s === "ok" ? s : "error"));
    }
  }, []);
  useEffect(() => {
    // Asked for once straight away, then every 15 seconds while the tab is in view.
    const first = setTimeout(loadTeams, 0);
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") loadTeams();
    }, 15000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [loadTeams]);

  const reload = () => {
    setState("loading");
    load();
  };

  // A text can arrive in any conversation, not just the open one, so the
  // list refreshes itself as well - silently, so it never flashes a
  // spinner over something being read, and never while the tab is hidden.
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") load(true);
    }, 12000);
    return () => clearInterval(timer);
  }, [load]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const notes = await listThreadAnnotations().catch(() => ({}));
      if (!alive) return;
      setAnnotations(notes);
    })();
    return () => { alive = false; };
  }, []);

  // Whoever is texting us may already be a customer. Matched on the digits
  // of the number on file, so formatting differences don't hide a match.
  // No Customers page in this app, so a number is named by the contact
  // book or by the conversation itself.
  const customerFor = useCallback((_remote: string) => "", []);
  const customerIdFor = useCallback((_remote: string) => "", []);

  const contactFor = useCallback(
    (remote: string) => (remote ? contacts[remote.slice(-10)] : undefined),
    [contacts],
  );

  /** What to call the other party, in order of how much we know. */
  const nameFor = useCallback(
    (c: SmsConversation) =>
      c.name || (!c.isGroup && contactFor(c.remote)?.name) || partyName(c, names, customerFor(c.remote), contacts),
    [contactFor, names, customerFor, contacts],
  );

  // Which extension is the viewer? The ERP knows their name and RingLogix
  // knows the extensions; the name is what both agree on. Only used to add
  // "(you)" to a label, so a miss costs nothing.
  const meExtension = useMemo(() => {
    const mine = (authUser?.displayName ?? "").trim().toLowerCase();
    if (!mine) return "";
    return Object.entries(names).find(([, n]) => n.trim().toLowerCase() === mine)?.[0] ?? "";
  }, [names, authUser?.displayName]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return conversations.filter((c) => {
      if (filter === "unread" && !c.unread) return false;
      if (filter === "tagged" && !annotations[c.sessionId]?.tags?.length) return false;
      if (!q) return true;
      // Digits only when the query has some. "".includes("") is true, so
      // matching the number against a stripped text query made every
      // conversation a match and the search did nothing at all.
      const digits = q.replace(/\D/g, "");
      const name = nameFor(c).toLowerCase();
      const tagLabels = tagSet.known(annotations[c.sessionId]?.tags)
        .map((t) => t.label.toLowerCase())
        .join(" ");
      return (
        name.includes(q) ||
        (digits.length >= 3 && (c.remote.includes(digits) || c.ourNumber.includes(digits))) ||
        c.lastMessage.toLowerCase().includes(q) ||
        tagLabels.includes(q) ||
        (annotations[c.sessionId]?.notes ?? "").toLowerCase().includes(q) ||
        Boolean(hits[c.sessionId])
      );
    });
  }, [conversations, search, filter, nameFor, annotations, tagSet, hits]);

  const current = conversations.find((c) => c.sessionId === selected) ?? filtered[0];
  const unreadCount = conversations.filter((c) => c.unread).length;
  const taggedCount = conversations.filter((c) => annotations[c.sessionId]?.tags?.length).length;

  async function commitName(c: SmsConversation, value?: string) {
    const next = (value ?? draftName).replace(/\s+/g, " ").trim();
    setRenaming(false);
    if (next === c.name) return;
    try {
      const res = await fetch("/api/ringlogix/messages/name", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: c.sessionId, user: c.user, domain: c.domain, name: next,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message ?? data.error ?? "Couldn't rename that");
      load(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't rename that");
    }
  }

  async function setRead(c: SmsConversation, read: boolean) {
    // Optimistic: the round trip to the PBX takes a second or two, and a
    // click that appears to do nothing gets clicked again.
    setConversations((prev) => prev.map((x) => (x.sessionId === c.sessionId ? { ...x, unread: !read } : x)));
    try {
      const res = await fetch(c.channel === "whatsapp" ? "/api/whatsapp/read" : c.channel === "teams" ? "/api/teams/read" : "/api/ringlogix/messages/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: c.sessionId, user: c.user, domain: c.domain, read }),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? "Couldn't change that");
    } catch (e) {
      setConversations((prev) => prev.map((x) => (x.sessionId === c.sessionId ? { ...x, unread: c.unread } : x)));
      toast.error(e instanceof Error ? e.message : "Couldn't change that");
    }
  }

  // Every unread conversation this person can see, marked read. A few at a
  // time: the phone system refuses bursts (429).
  async function markAllRead() {
    const targets = conversations.filter((c) => c.unread);
    if (!targets.length) return;
    const ok = await confirmAll({
      title: `Mark ${targets.length} conversation${targets.length === 1 ? "" : "s"} as read?`,
      description: "They're marked read for everyone, here, in the mobile app and in Teams.",
      confirmLabel: "Mark all read",
    });
    if (!ok) return;
    setMarkingAll(true);
    const ids = new Set(targets.map((c) => c.sessionId));
    setConversations((prev) => prev.map((x) => (ids.has(x.sessionId) ? { ...x, unread: false } : x)));
    setUnreadMessages(0);
    // Texts and WhatsApp in one server request (it marks, re-reads and
    // retries); Teams chats are each person's own, so those go one by one.
    let remaining = 0;
    let failed = false;
    const res = await fetch("/api/ringlogix/messages/read-all", { method: "POST" }).catch(() => null);
    const data = res?.ok ? ((await res.json().catch(() => ({}))) as { remaining?: number }) : null;
    if (!data) failed = true; else remaining = data.remaining ?? 0;
    for (const c of targets.filter((t) => t.channel === "teams")) {
      const r = await fetch("/api/teams/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: c.sessionId, read: true }),
      }).catch(() => null);
      if (!r?.ok) remaining++;
    }
    setMarkingAll(false);
    // Whatever the phone system now says wins, including anything that
    // arrived meanwhile.
    await load(true);
    if (failed) toast.error("Couldn't mark them read. Try again in a moment.");
    else if (remaining) toast.error(`${remaining} couldn't be marked read. Try again in a moment.`);
    else toast.success(`Marked ${targets.length} conversation${targets.length === 1 ? "" : "s"} as read`);
  }

  async function saveAnnotation(
    c: SmsConversation,
    patch: { notes?: string; tags?: string[] },
  ): Promise<boolean> {
    const saved = await saveThreadAnnotation(
      c.sessionId,
      { ...patch, domain: c.domain },
      authUser?.displayName || authUser?.email || "",
    );
    if (!saved) {
      toast.error("Couldn't save that — supabase/migration-message-threads.sql may not have been run yet.");
      return false;
    }
    setAnnotations((prev) => ({ ...prev, [c.sessionId]: saved }));
    // Tags put the conversation on the Tasks board (and take it off again).
    if (patch.tags !== undefined) {
      const number = c.isGroup ? "" : formatPhone(c.remote) || c.remote;
      syncConversationTask(
        { sessionId: c.sessionId, name: nameFor(c), number },
        patch.tags,
        { name: authUser?.displayName || authUser?.email || "", employeeId: authUser?.accessEmployeeId },
        tagSet.tags.map((t) => t.key),
      )
        .then((r) => {
          if (r === "created") toast.success("Added to Tasks.");
          else if (r === "removed") toast.success("Taken off Tasks.");
        })
        .catch((e) => toast.error(`Tagged, but the task didn't update: ${e instanceof Error ? e.message : "try again"}`));
    }
    return true;
  }

  const suggestions = useMemo(() => {
    const seen = new Set<string>();
    const out: Array<{ number: string; label: string; from: string; kind: "number" | "extension" }> = [];
    for (const c of conversations) {
      for (const n of c.remoteNumbers) {
        const key = n.slice(-10);
        if (!key || seen.has(key)) continue;
        seen.add(key);
        out.push({
          number: n,
          label: c.isGroup ? formatPhone(n) || n : nameFor(c),
          from: "conversation",
          kind: "number",
        });
      }
    }
    for (const [digits, info] of Object.entries(contacts)) {
      if (seen.has(digits)) continue;
      seen.add(digits);
      out.push({ number: digits, label: info.name, from: "contact", kind: "number" });
    }
    // Colleagues, by extension. Not a text - an internal chat, which is
    // how people here message each other and what shows up in Teams.
    for (const [ext, name] of Object.entries(names)) {
      if (ext === meExtension) continue;
      out.push({ number: ext, label: name, from: `colleague · ext ${ext}`, kind: "extension" });
    }
    return out;
  }, [conversations, contacts, nameFor, names, meExtension]);

  const FILTERS: { key: Filter; label: string; n: number; Icon: typeof Inbox }[] = [
    { key: "all", label: "All", n: conversations.length, Icon: Inbox },
    { key: "unread", label: "Unread", n: unreadCount, Icon: Mail },
    { key: "tagged", label: "Tagged", n: taggedCount, Icon: TagIcon },
  ];

  return (
    // The viewport exactly, so the page itself never scrolls: the shell is
    // 100vh with a 3.5rem bar and 1.75rem of padding top and bottom (phones:
    // a search row too, and 1.5rem). dvh on small screens, where the
    // browser's own chrome comes and goes as you scroll.
    // The Header's subtitle adds 1rem over a bare title row (2.25rem on a
    // phone, where it wraps to two lines).
    <div className="flex flex-col h-[calc(100dvh-13.75rem)] md:h-[calc(100vh-8rem)] min-h-125 md:min-h-0">
      {scheduling && (
        <ScheduledMessages
          conversations={conversations.map((c) => ({
            sessionId: c.sessionId, user: c.user, label: nameFor(c), isGroup: c.isGroup,
          }))}
          contacts={Object.entries(contacts).map(([number, info]) => ({ number, name: info.name }))}
          senders={senders}
          prefill={scheduling.prefill}
          onClose={() => setScheduling(null)}
        />
      )}
      {/* On a phone the title and the actions stay on one row (the subtitle
          wraps instead), so the height taken off the panes below is known. */}
      <Header
        title="Messages"
        subtitle="Texts with customers on every company number."
        className="mb-3 shrink-0 max-md:flex-nowrap"
        actions={
          // One unwrapping group, so on a phone the buttons keep their row.
          <div className="flex items-center gap-2 shrink-0">
            {unreadCount > 0 && (
              <button
                onClick={() => void markAllRead()}
                disabled={markingAll || state !== "ok"}
                data-tip={`Mark all ${unreadCount} unread conversations as read`}
                className="btn btn-secondary"
              >
                {markingAll ? <RefreshCw className="animate-spin" /> : <CheckCheck />}
                <span className="hidden sm:inline">{markingAll ? "Marking…" : "Mark all read"}</span>
              </button>
            )}
            {canSchedule && (
              <button
                onClick={() => setScheduling({ prefill: null })}
                disabled={state !== "ok"}
                data-tip="Texts set to go out later or on a repeat"
                className="btn btn-secondary"
              >
                <CalendarClock />
                <span className="hidden sm:inline">Scheduled</span>
              </button>
            )}
            <button
              onClick={reload}
              disabled={state === "loading"}
              data-tip="Fetch the latest conversations"
              aria-label="Refresh"
              className="btn btn-secondary btn-icon"
            >
              <RefreshCw className={state === "loading" ? "animate-spin" : ""} />
            </button>
            <button
              onClick={() => setShowDetails((v) => !v)}
              data-tip={showDetails ? "Hide notes and tags" : "Show notes and tags"}
              className={`btn btn-secondary btn-icon hidden lg:inline-flex ${
                showDetails ? "bg-surface-3 border-line-strong text-fg" : "text-fg-muted"
              }`}
            >
              <PanelRight />
            </button>
          </div>
        }
      />

      {state === "loading" && (
        <div className="card p-12 text-center">
          <RefreshCw className="w-5 h-5 animate-spin text-fg-faint mx-auto mb-3" />
          <p className="text-sm text-fg-muted">Reading your conversations…</p>
        </div>
      )}

      {(state === "unconfigured" || state === "denied" || state === "error") && (
        <div className="card p-12 text-center">
          <AlertCircle className={`w-5 h-5 mx-auto mb-3 ${state === "error" ? "text-ink-rose" : "text-ink-amber"}`} />
          <p className="text-sm font-medium text-fg mb-1">
            {state === "unconfigured" ? "The phone system isn't connected"
              : state === "denied" ? "The phone system won't let us read this"
              : "Couldn't load your messages"}
          </p>
          <p className="text-xs text-fg-subtle max-w-md mx-auto">{error}</p>
          {state === "error" && (
            <button onClick={reload} className="btn btn-secondary btn-sm mt-4">Retry</button>
          )}
        </div>
      )}

      {state === "ok" && (
        <div className="card flex-1 min-h-0 overflow-hidden">
          <div
            className={`grid h-full min-h-0 grid-cols-1 md:grid-cols-[20rem_1fr] ${
              showDetails && current ? "lg:grid-cols-[20rem_1fr_18rem]" : ""
            }`}
          >
            {/* ── The list ── */}
            <aside
              className={`md:border-r border-line flex-col min-h-0 ${
                pane === "list" ? "flex" : "hidden md:flex"
              }`}
            >
              {/* One row: search, which conversations, start a new one. */}
              <div className="p-2.5 border-b border-line shrink-0">
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <Search className="w-3.5 h-3.5 text-fg-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder={search.trim() ? "Search" : `Search ${conversations.length}`}
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      className="input h-8 pl-8 pr-2"
                    />
                  </div>
                  <div className="w-[6.75rem] shrink-0">
                    <Select
                      value={filter}
                      onChange={(v) => setFilter(v as typeof filter)}
                      options={FILTERS.map((f) => ({ value: f.key, label: f.n > 0 ? `${f.label} · ${f.n}` : f.label }))}
                    />
                  </div>
                  <button
                    onClick={() => { setComposing(true); setPane("thread"); }}
                    disabled={senders.length === 0 && teamsState !== "ok"}
                    data-tip="Text a number we haven't spoken to"
                    className="btn btn-primary btn-sm btn-icon shrink-0"
                  >
                    <PenSquare />
                  </button>
                </div>
                {search.trim() && (
                  <p className="flex items-center gap-1.5 text-[11px] text-fg-subtle px-1 pt-1.5">
                    {searchingContent && <Loader2 className="w-3 h-3 animate-spin" />}
                    {filtered.length} of {conversations.length}
                    {searchQ.length >= 2 && (searchingContent ? " · searching inside messages…" : contentHits.partial ? " · searched the newest messages" : " · searched every message")}
                  </p>
                )}
              </div>

              <div className="flex-1 overflow-y-auto min-h-0">
                {teamsState === "connect" && !teamsHidden && (
                  <div className="m-2 rounded-lg border border-line bg-surface-2 p-3 flex gap-2.5">
                    <TeamsMark />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium text-fg">See your Teams chats here</span>
                      <span className="block text-[12px] text-fg-muted mt-0.5">Connect your Microsoft account once, and your Teams chats show up with your texts. Only you see your chats.</span>
                      <span className="flex gap-1.5 mt-2">
                        <a href="/api/outlook-calendar/connect?next=messages" className="btn btn-primary btn-sm">Connect Teams</a>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          onClick={() => {
                            setTeamsHidden(true);
                            try { localStorage.setItem("messages.teamsPromptHidden", "1"); } catch { /* storage blocked */ }
                          }}
                        >
                          Not now
                        </button>
                      </span>
                    </span>
                  </div>
                )}
                {filtered.length === 0 && (
                  <div className="px-4 py-10 text-center">
                    <p className="text-sm text-fg-muted">
                      {conversations.length === 0
                        ? "No texts yet."
                        : search.trim()
                          ? `Nothing matches “${search.trim()}”.`
                          : "Nothing in this view."}
                    </p>
                    {search.trim() && (
                      <button
                        onClick={() => setSearch("")}
                        className="btn btn-ghost btn-sm mt-2"
                      >
                        Clear search
                      </button>
                    )}
                  </div>
                )}
                {filtered.map((c) => {
                  const active = current?.sessionId === c.sessionId;
                  const name = nameFor(c);
                  const tags = tagSet.known(annotations[c.sessionId]?.tags);
                  return (
                    <button
                      key={c.sessionId}
                      onClick={() => { setSelected(c.sessionId); setPane("thread"); setComposing(false); setRenaming(false); }}
                      className={`w-full text-left px-3 py-2.5 border-b border-line-soft flex gap-2.5 transition-colors ${
                        active ? "bg-surface-3" : "hover:bg-surface-2"
                      }`}
                    >
                      <Avatar name={name} />
                      <span className="min-w-0 flex-1">
                        <span className={`flex items-center gap-1 text-sm ${c.unread ? "font-semibold text-fg" : "text-fg-muted"}`}>
                          <span className="truncate">{name}</span>
                          {c.channel === "whatsapp" && <WhatsAppMark />}
                          {c.channel === "teams" && <TeamsMark />}
                          {restricted.has(c.sessionId) && (
                            <span data-tip="Only some people can see this" className="shrink-0 text-fg-subtle"><Lock className="w-3 h-3" /></span>
                          )}
                        </span>
                        {searchQ.length >= 2 && hits[c.sessionId] && !c.lastMessage.toLowerCase().includes(searchQ) ? (
                          // Found further back in the conversation: show where.
                          <span className="block text-xs text-fg-muted truncate mt-0.5" title={hits[c.sessionId].snippet}>
                            <Search className="inline w-3 h-3 -mt-px mr-1 text-fg-subtle" />
                            <Highlight text={hits[c.sessionId].snippet} q={searchQ} />
                            {hits[c.sessionId].count > 1 && <span className="text-fg-subtle"> · {hits[c.sessionId].count} matches</span>}
                          </span>
                        ) : (
                          <span className="block text-xs text-fg-subtle truncate mt-0.5">
                            {c.theirTurn ? "" : "You: "}
                            {searchQ.length >= 2 ? <Highlight text={c.lastMessage.replace(/\s+/g, " ") || "(media)"} q={searchQ} /> : (c.lastMessage.replace(/\s+/g, " ") || "(media)")}
                          </span>
                        )}
                        {tags.length > 0 && (
                          <span className="flex flex-wrap items-center gap-1 mt-1">
                            {tags.map((t) => (
                              <span key={t.key} className={`badge ${t.className}`}>
                                {t.label}
                              </span>
                            ))}
                          </span>
                        )}
                      </span>
                      {/* Time, with the unread mark beneath it - the way
                          every phone shows it, and it leaves the preview
                          a full line rather than sharing one with a dot. */}
                      <span className="flex flex-col items-end gap-1.5 shrink-0 pt-0.5">
                        <span className="text-[11px] text-fg-subtle whitespace-nowrap">{shortTime(c.lastAt)}</span>
                        {c.unread && (
                          <span
                            data-tip="Unread"
                            className="w-2 h-2 rounded-full bg-brand"
                          />
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>

            {/* ── The conversation ── */}
            <section
              className={`flex-col min-h-0 min-w-0 ${pane === "thread" ? "flex" : "hidden md:flex"}`}
            >
              {composing ? (
                <NewMessage
                  initialTo={toHandled && linkedTo ? (formatPhone(linkedTo) || linkedTo) : ""}
                  senders={senders}
                  domain={conversations[0]?.domain ?? ""}
                  suggestions={suggestions}
                  whatsapp={whatsappOn}
                  teams={teamsState === "ok"}
                  onClose={() => { setComposing(false); setPane("list"); }}
                  onSent={(sessionId) => {
                    setComposing(false);
                    // Straight into the conversation it created, which is
                    // where anybody who just sent a text wants to be.
                    if (sessionId) setSelected(sessionId);
                    if (sessionId.startsWith("teams:")) loadTeams(); else load(true);
                  }}
                />
              ) : current ? (
                <>
                  <header className="flex items-center justify-between gap-3 px-5 py-3 border-b border-line shrink-0">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        onClick={() => { setPane("list"); setMobileDetails(false); }}
                        data-tip="Back to conversations"
                        className="btn btn-ghost btn-sm btn-icon md:hidden -ml-1 shrink-0"
                      >
                        <ChevronLeft />
                      </button>
                      <Avatar name={nameFor(current)} />
                      <div className="min-w-0">
                        {renaming ? (
                          <input
                            autoFocus
                            value={draftName}
                            maxLength={60}
                            onChange={(e) => setDraftName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") { e.preventDefault(); commitName(current); }
                              if (e.key === "Escape") setRenaming(false);
                            }}
                            placeholder={current.isGroup ? "Name this group" : "Name this conversation"}
                            className="w-full text-sm text-fg placeholder:text-fg-subtle bg-input border border-brand rounded-lg px-2.5 h-8 outline-none ring-3 ring-brand/15"
                          />
                        ) : (
                          <p className="text-sm font-semibold text-fg truncate">
                            {nameFor(current)}
                          </p>
                        )}
                        <p className={`text-[11px] text-fg-subtle truncate items-center gap-2 ${renaming ? "hidden" : "flex"}`}>
                          {current.channel === "teams"
                            ? <><TeamsMark /> Teams · {current.isGroup ? `${(current.teamsMembers ?? []).length + 1} people` : "chat"}</>
                            : current.isGroup && current.remoteNumbers.length > 1
                            ? `Group · ${current.remoteNumbers.length} people`
                            : current.remote
                              ? <>{current.channel === "whatsapp" && <><WhatsAppMark /> WhatsApp · </>}{current.channel === "whatsapp" && !/^1?\d{10}$/.test(current.remote) ? `+${current.remote}` : formatPhone(current.remote) || current.remote}</>
                              : `Extension ${current.remoteExtension}`}
                          {current.muted && (
                            <span className="inline-flex items-center gap-1"><BellOff className="w-3 h-3" /> muted</span>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {renaming ? (
                        <>
                          <button
                            onClick={() => commitName(current)}
                            className="btn btn-primary btn-sm"
                          >
                            <Check />
                            Save
                          </button>
                          <button
                            onClick={() => setRenaming(false)}
                            className="btn btn-secondary btn-sm"
                          >
                            Cancel
                          </button>
                          {current.name && (
                            <button
                              onClick={() => { setDraftName(""); commitName(current, ""); }}
                              data-tip="Remove the name"
                              className="btn btn-danger-ghost btn-sm btn-icon"
                            >
                              <Trash2 />
                            </button>
                          )}
                        </>
                      ) : current.channel === "whatsapp" || current.channel === "teams" ? null : (
                        <button
                          onClick={() => { setDraftName(current.name); setRenaming(true); }}
                          data-tip={current.name ? "Rename this conversation" : "Give this conversation a name"}
                          className="btn btn-secondary btn-sm btn-icon text-fg-muted"
                        >
                          <Pencil />
                        </button>
                      )}
                      {/* Not `hidden`: the attribute sets display:none and
                          the element's own flex class overrides it, so the
                          button stayed on screen mid-rename. */}
                      {!renaming && (
                      <button
                        onClick={() => setRead(current, current.unread)}
                        data-tip={current.channel === "whatsapp" ? (current.unread ? "Mark read (they see it as read on WhatsApp)" : "Mark unread here") : current.channel === "teams" ? (current.unread ? "Mark read, here and in Teams" : "Mark unread, here and in Teams") : current.unread ? "Mark read, here and in Teams" : "Mark unread, here and in Teams"}
                        className="btn btn-secondary btn-sm"
                      >
                        {current.unread ? <MailOpen /> : <Mail />}
                        {current.unread ? "Mark read" : "Mark unread"}
                      </button>
                      )}
                      <button
                        onClick={() => setMobileDetails((v) => !v)}
                        data-tip={mobileDetails ? "Back to the conversation" : "Notes and tags"}
                        className={`btn btn-secondary btn-sm btn-icon lg:hidden ${
                          mobileDetails ? "bg-surface-3 border-line-strong text-fg" : "text-fg-muted"
                        }`}
                      >
                        <TagIcon />
                      </button>
                    </div>
                  </header>

                  {mobileDetails ? (
                    <div className="lg:hidden flex-1 min-h-0">
                      <Details
                        key={`m-${current.sessionId}`}
                        conversation={current}
                        annotation={annotations[current.sessionId]}
                        contact={current.isGroup ? undefined : contactFor(current.remote)}
                        contacts={contacts}
                        canManageAccess={canManageAccess}
                        onAccessChanged={() => load(true)}
                        customer={customerFor(current.remote)}
                        customerId={customerIdFor(current.remote)}
                        displayName={nameFor(current)}
                        onContactSaved={() => load(true)}
                        names={names}
                        numberLabels={numberLabels}
                        meExtension={meExtension}
                        onSave={(patch) => saveAnnotation(current, patch)}
                      />
                    </div>
                  ) : null}
                  <div className={mobileDetails ? "hidden lg:flex lg:flex-col flex-1 min-h-0" : "flex flex-col flex-1 min-h-0"}>
                    <Thread
                      key={current.sessionId}
                      conversation={current}
                      customer={customerFor(current.remote)}
                      names={names}
                      contacts={contacts}
                      meExtension={meExtension}
                      meName={authUser?.displayName ?? ""}
                      onSent={() => load(true)}
                      onSchedule={canSchedule
                        ? (draft) => setScheduling({
                            prefill: { sessionId: current.sessionId, user: current.user, label: nameFor(current), text: draft },
                          })
                        : undefined}
                    />
                  </div>
                </>
              ) : (
                <div className="h-full flex items-center justify-center">
                  <div className="text-center">
                    <MessageSquare className="w-5 h-5 text-fg-faint mx-auto mb-2" />
                    <p className="text-sm text-fg-muted">Pick a conversation.</p>
                  </div>
                </div>
              )}
            </section>

            {/* ── Notes and tags ── */}
            {showDetails && current && (
              <aside className="hidden lg:block border-l border-line min-h-0">
                <Details
                  key={current.sessionId}
                  conversation={current}
                  annotation={annotations[current.sessionId]}
                  contact={current.isGroup ? undefined : contactFor(current.remote)}
                  contacts={contacts}
                  canManageAccess={canManageAccess}
                  onAccessChanged={() => load(true)}
                  customer={customerFor(current.remote)}
                  customerId={customerIdFor(current.remote)}
                  displayName={nameFor(current)}
                  onContactSaved={() => load(true)}
                  names={names}
                  numberLabels={numberLabels}
                  meExtension={meExtension}
                  onSave={(patch) => saveAnnotation(current, patch)}
                />
              </aside>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * "Create task" from a conversation: the Add Task drawer, filled in with
 * who it's about, a link back to the thread, and the conversation's tags -
 * the same tag set Tasks filters by, so a "Follow up" text becomes a
 * "Follow up" task.
 */
function CreateTaskFromConversation({ name, number, sessionId, tags }: { name: string; number: string; sessionId: string; tags: string[] }) {
  const { authUser } = useAuth();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const link = `/messages?session=${encodeURIComponent(sessionId)}`;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="btn btn-secondary btn-sm mt-3 w-full"
      >
        <ListPlus /> Create task from this conversation
      </button>
      {open && (
        <AddTaskDrawer
          open
          onClose={() => setOpen(false)}
          initial={{
            title: `Follow up with ${name}`,
            description: `${number ? `${formatPhone(number) || number}
` : ""}From the conversation: ${link}`,
            tags,
          }}
          onAdd={async (card) => {
            try {
              await addTask({ ...card, createdBy: authUser?.accessEmployeeId ?? undefined });
              toast.success("Task created. It's on the Tasks board.");
              setOpen(false);
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Couldn't create the task");
            }
          }}
        />
      )}
    </>
  );
}
