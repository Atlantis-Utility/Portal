/**
 * How much of Messages a person sees, set by an administrator in Edit
 * Profile (employees.data.messagesScope).
 *
 *   all       every conversation, the shared inbox as it always was;
 *   numbers   conversations on the company numbers ticked for them, plus
 *             their own chats with colleagues;
 *   internal  only their own chats with colleagues' extensions, no
 *             customer texts at all.
 *
 * Administrators see everything whatever this says, and a conversation
 * shared with someone by name (conversation_access) shows for them in any
 * mode. Enforced on the server (lib/messages/access.ts); the browser only
 * reads it to hide what the server would refuse anyway.
 */
export type MessagesMode = "all" | "numbers" | "internal";

export interface MessagesScope {
  mode: MessagesMode;
  /** Company numbers, last ten digits. Only used in "numbers" mode. */
  numbers: string[];
}

export const ALL_MESSAGES: MessagesScope = { mode: "all", numbers: [] };

export const last10 = (n: string | undefined | null) => String(n ?? "").replace(/\D/g, "").slice(-10);

/** Read the stored value, tolerating anything malformed as "all". */
export function scopeOf(raw: unknown): MessagesScope {
  const r = raw as Partial<MessagesScope> | null | undefined;
  if (!r || (r.mode !== "numbers" && r.mode !== "internal")) return ALL_MESSAGES;
  const numbers = Array.isArray(r.numbers) ? [...new Set(r.numbers.map(last10).filter((n) => n.length === 10))] : [];
  return { mode: r.mode, numbers: r.mode === "numbers" ? numbers : [] };
}

export interface ScopedConversation {
  sessionId: string;
  /** The extension holding the conversation. */
  user?: string;
  /** The colleague on the far side of an internal chat. */
  remoteExtension?: string;
  /** Our number on a text. */
  ourNumber?: string;
}

/**
 * Whether a conversation falls inside someone's scope. `extension` is the
 * extension they call as; internal chats only count when they're a party.
 */
export function inScope(scope: MessagesScope, extension: string | null | undefined, c: ScopedConversation): boolean {
  if (scope.mode === "all") return true;
  // Personal Teams chats are already each person's own.
  if (c.sessionId.startsWith("teams:")) return true;
  if (c.remoteExtension) {
    return Boolean(extension) && (c.user === extension || c.remoteExtension === extension);
  }
  if (scope.mode === "internal") return false;
  if (c.sessionId.startsWith("wa:")) return false;
  const ours = last10(c.ourNumber);
  return Boolean(ours) && scope.numbers.includes(ours);
}

/** Whether they may start a text from this number (internal chats are checked by inScope). */
export function maySendFrom(scope: MessagesScope, number: string): boolean {
  if (scope.mode === "all") return true;
  if (scope.mode === "internal") return false;
  return scope.numbers.includes(last10(number));
}
