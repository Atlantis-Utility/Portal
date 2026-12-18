import "server-only";
import { coreApi, getCallHistory, getSubscribers, getUcConversations, RingLogixError } from "./ringlogix";
import { withCache } from "./server-cache";
import { digitsOf, parseTimestamp } from "./ringlogix-messages";

/**
 * The Inbox: voicemails and calls, beside the texts Messages already has.
 *
 * Voicemails come from RingLogix's UC Inbox (`conversation/read`), which is
 * per extension and refuses `user=*`; calls come from call history
 * (`cdr2/read`), which UC Inbox documents but never returns here.
 *
 * Voicemail times are UTC without a marker, like messages - despite each
 * row saying `TimeZone: US/Pacific`. Checked against the call record of the
 * same voicemail (2026-11-23): it began 25 s before the stored time, in UTC.
 */

export interface Voicemail {
  /** RingLogix's index, "vm-2026…"; unique within the extension. */
  id: string;
  /** The extension whose box it's in. */
  user: string;
  at: number;
  durationSec: number;
  fromName: string;
  /** A caller from outside: their number, digits only. */
  fromNumber: string;
  /** A colleague: their extension. */
  fromExtension: string;
  transcription: string;
}

export interface CallRecord {
  id: string;
  at: number;
  direction: "in" | "out" | "internal";
  /** Answered by a person (or the auto attendant), not sent to voicemail. */
  answered: boolean;
  voicemail: boolean;
  talkSec: number;
  fromName: string;
  fromNumber: string;
  fromExtension: string;
  /** Who was dialled: a number for outgoing calls, our number for incoming. */
  toNumber: string;
  /** Our extension on the call, when there was one. */
  toExtension: string;
  /** RingLogix transcribed it (so it was recorded): details at /api/calls/[id]. */
  transcribed: boolean;
  /** This leg came from a transfer (or a park): who moved it, and where to. */
  transfer: Transfer | null;
  /**
   * A star code dialled from one of our phones ("*35102" = pick up the call
   * ringing 102), not a call to a person. Null for ordinary calls.
   */
  featureCode: string | null;
}

/**
 * A call moved on by someone. RingLogix marks the new leg by dialling the
 * target with an "X" in front ("X100": transferred to 100), and `by_sub` is
 * the extension that did it. A target that's a park spot is a park.
 * Seen in cdr2 and in live calls (`call-dialed-number`), 2026-12-01.
 */
export interface Transfer {
  /** The extension that transferred it; empty when RingLogix doesn't say. */
  by: string;
  to: string;
  parked: boolean;
  /** Handed to the target's voicemail rather than to the person. */
  voicemail?: boolean;
}

/** Park spots are call queues 7xx behind the Directed-Parktrieve rule (see lib/phone.ts). */
const PARK_SPOT = /^7[1-4]\d$/;

function transferOf(dialled: string | null | undefined, by: string | null | undefined): Transfer | null {
  const m = /^X(\d{1,6})$/i.exec((dialled ?? "").trim());
  if (!m) return null;
  return { by: (by ?? "").trim(), to: m[1], parked: PARK_SPOT.test(m[1]) };
}

/** A raw UC Inbox voicemail row; only what's read here. */
interface RawVoicemail {
  conversation_type?: string;
  index?: string;
  filedate?: string;
  NmsRecDuration?: string;
  length?: number | string;
  FromName?: string;
  FromUser?: string;
  FromHost?: string;
  NmsAni?: string;
  transcription?: string;
  remotepath?: string;
}

const CONCURRENCY = 3; // more than this and the phone system answers 429

async function withRetry<T>(work: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      const limited = err instanceof RingLogixError && err.status === 429;
      if (!limited || attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 1100 * (attempt + 1)));
    }
  }
}

async function pooled<T, R>(items: T[], work: (item: T) => Promise<R[]>): Promise<R[]> {
  const out: R[] = [];
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    for (;;) {
      const i = cursor++;
      if (i >= items.length) return;
      try {
        out.push(...(await work(items[i])));
      } catch {
        // One extension refusing doesn't empty everyone else's voicemail.
      }
    }
  }));
  return out;
}

/** Every extension's box, read three at a time. */
async function rawVoicemails(domain: string): Promise<Array<RawVoicemail & { user: string }>> {
  const subscribers = ((await getSubscribers(domain)) ?? []) as Array<{ user?: string }>;
  // "api" is the integration's own login; it has no mailbox.
  const users = [...new Set(subscribers.map((s) => s.user ?? "").filter((u) => u && u !== "api"))];
  return pooled(users, async (user) => {
    const rows = ((await withRetry(() => getUcConversations(domain, user))) ?? []) as RawVoicemail[];
    return rows.filter((r) => r.conversation_type === "vmail" && r.index).map((r) => ({ ...r, user }));
  });
}

function toVoicemail(r: RawVoicemail & { user: string }, domain: string): Voicemail {
  const internal = (r.FromHost ?? "") === domain;
  return {
    id: r.index ?? "",
    user: r.user,
    at: parseTimestamp(r.filedate),
    durationSec: Number(r.NmsRecDuration ?? r.length ?? 0) || 0,
    fromName: (r.FromName ?? "").trim(),
    fromNumber: internal ? "" : digitsOf(r.NmsAni || r.FromUser),
    fromExtension: internal ? (r.FromUser ?? "") : "",
    transcription: (r.transcription ?? "").trim(),
  };
}

export async function loadVoicemails(domain: string): Promise<Voicemail[]> {
  const rows = await rawVoicemails(domain);
  return rows.map((r) => toVoicemail(r, domain)).sort((a, b) => b.at - a.at);
}

/** One extension's box: one request, for the portal phone. */
export async function loadVoicemailsFor(domain: string, user: string): Promise<Voicemail[]> {
  const rows = ((await withRetry(() => getUcConversations(domain, user))) ?? []) as RawVoicemail[];
  return rows
    .filter((r) => r.conversation_type === "vmail" && r.index)
    .map((r) => toVoicemail({ ...r, user }, domain))
    .sort((a, b) => b.at - a.at);
}

/** Whether a call involved this extension, whichever way it went. */
export function callInvolves(c: CallRecord, extension: string): boolean {
  return c.fromExtension === extension || c.toExtension === extension;
}

/**
 * The recording's address, for the audio proxy only. It works without any
 * login at all, so it never goes to the browser.
 */
export async function voicemailAudioUrl(domain: string, user: string, id: string): Promise<string | null> {
  const rows = ((await withRetry(() => getUcConversations(domain, user))) ?? []) as RawVoicemail[];
  const row = rows.find((r) => r.conversation_type === "vmail" && r.index === id);
  return row?.remotepath ? row.remotepath.replace(/&amp;/g, "&") : null;
}

// ── Calls ───────────────────────────────────────────────────────────────

interface RawCall {
  cdr_id?: string;
  type?: string | number;
  hide?: string | number;
  orig_sub?: string | null;
  orig_from_uri?: string | null;
  orig_from_name?: string | null;
  orig_to_user?: string | null;
  by_sub?: string | null;
  term_sub?: string | null;
  term_to_uri?: string | null;
  time_start?: string | number;
  time_answer?: string | number | null;
  time_talking?: string | number | null;
  transcription_job_id?: string | number | null;
}

/** "sip:18055551234@192.92.8.30" -> "18055551234". */
function uriUser(uri: string | null | undefined): string {
  return (uri ?? "").replace(/^sips?:/, "").split("@")[0] ?? "";
}

const utc = (ms: number) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

function toCall(r: RawCall): CallRecord | null {
  const at = Number(r.time_start ?? 0) * 1000;
  if (!at || String(r.hide ?? "0") === "1") return null;
  const type = String(r.type ?? "");
  // Type 2 is an outside call handed on to someone's voicemail: by the auto
  // attendant, a queue or a person who picked it up first (by_sub), or
  // straight there when nobody answered (by_sub = the mailbox's owner).
  // It's the caller's call, not an internal one. Seen 2026-12-17.
  const handedOn = type === "2";
  const direction = type === "0" ? "out" : type === "1" || handedOn ? "in" : "internal";
  const voicemail = /vmail/i.test(r.term_to_uri ?? "");
  const answered = Number(r.time_answer ?? 0) > 0 && !voicemail;
  const fromUser = uriUser(r.orig_from_uri);
  const by = (r.by_sub ?? "").trim();
  const term = (r.term_sub ?? "").trim();
  const transfer = transferOf(r.orig_to_user, r.by_sub)
    ?? (handedOn && by && term && by !== term ? { by, to: term, parked: false, voicemail } : null);
  const dialled = (r.orig_to_user ?? "").trim();
  const featureCode = /^\*\d/.test(dialled) ? dialled : null;
  return {
    id: r.cdr_id ?? `${at}-${fromUser}`,
    at,
    direction,
    answered,
    voicemail,
    talkSec: Number(r.time_talking ?? 0) || 0,
    fromName: (r.orig_from_name ?? "").trim(),
    fromNumber: direction === "in" ? digitsOf(fromUser) : "",
    fromExtension: direction === "in" ? "" : (r.orig_sub ?? "").trim(),
    toNumber: direction === "internal" || transfer || featureCode ? "" : digitsOf(r.orig_to_user ?? ""),
    toExtension: direction === "out" ? "" : (r.term_sub ?? transfer?.to ?? r.orig_to_user ?? "").trim(),
    transcribed: Boolean(r.transcription_job_id),
    transfer,
    featureCode,
  };
}

/**
 * The last `days` of calls. The window runs whole days in UTC so the cache
 * key (and RingLogix's answer) holds still between polls.
 */
export async function loadCalls(domain: string, days = 7, limit = 500): Promise<CallRecord[]> {
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);
  const start = utc(today.getTime() - (days - 1) * 86_400_000);
  const end = utc(today.getTime() + 86_400_000 - 1000);
  const rows = ((await withRetry(() => getCallHistory(domain, start, end, limit))) ?? []) as RawCall[];
  return rows.map(toCall).filter((c): c is CallRecord => Boolean(c)).sort((a, b) => b.at - a.at);
}

// ── Live calls ──────────────────────────────────────────────────────────

/** A call happening right now on the domain. */
export interface LiveCall {
  /** RingLogix's session id: a key, nothing that can act on the call. */
  id: string;
  direction: "in" | "out" | "internal";
  state: "ringing" | "talking" | "held" | "parked";
  startedAt: number;
  /** When it was picked up; null while it rings. */
  answeredAt: number | null;
  fromName: string;
  fromNumber: string;
  fromExtension: string;
  toNumber: string;
  toExtension: string;
  transfer: Transfer | null;
  /**
   * Every extension on any leg of the call (caller, callee, the phone that
   * picked it up, a transfer target). RingLogix lists a call once per leg
   * and only one leg is kept above, so "is this person on the call" asks
   * this, never toExtension alone.
   */
  parties: string[];
}

/** The raw v2 `/domains/{d}/calls` row; only what's read here. */
interface RawLiveCall {
  "call-session-id"?: string | number | null;
  "call-orig-user"?: string | number | null;
  "call-orig-name"?: string | null;
  "caller-id-name"?: string | null;
  "caller-id-number"?: string | number | null;
  "call-orig-from-user"?: string | number | null;
  "call-dialed-number"?: string | number | null;
  "call-term-user"?: string | number | null;
  "call-start-datetime"?: string | null;
  "call-answer-datetime"?: string | null;
  "call-orig-info"?: string | null;
  "call-term-info"?: string | null;
}

const str = (v: unknown) => (v === null || v === undefined ? "" : String(v)).trim();
const isExtension = (v: string) => /^\d{1,6}$/.test(v) && v.length <= 6;

function toLive(r: RawLiveCall): LiveCall | null {
  const id = str(r["call-session-id"]);
  if (!id) return null;
  const origUser = str(r["call-orig-user"]);
  const termUser = str(r["call-term-user"]);
  const dialled = str(r["call-dialed-number"]);
  const transfer = transferOf(dialled, "");
  const fromExtension = isExtension(origUser) ? origUser : "";
  const toExtension = isExtension(termUser) ? termUser : transfer?.to ?? "";
  const direction: LiveCall["direction"] = fromExtension ? (toExtension ? "internal" : "out") : "in";
  const startedAt = Date.parse(str(r["call-start-datetime"]));
  const answered = Date.parse(str(r["call-answer-datetime"]));
  const info = `${str(r["call-orig-info"])} ${str(r["call-term-info"])}`;
  const parked = PARK_SPOT.test(toExtension) || Boolean(transfer?.parked);
  // A call through the auto attendant carries the attendant's answer time
  // while it rings a person, so the far end's own state decides: "alerting"
  // (and the caller's "progressing") while it rings. Seen 2026-12-01.
  const ringing = /alert|ring|progress|trying|early/i.test(str(r["call-term-info"])) || !Number.isFinite(answered);
  return {
    id,
    direction,
    state: parked ? "parked" : /hold|held/i.test(info) ? "held" : ringing ? "ringing" : "talking",
    startedAt: Number.isFinite(startedAt) ? startedAt : Date.now(),
    answeredAt: ringing || !Number.isFinite(answered) ? null : answered,
    fromName: str(r["call-orig-name"] ?? r["caller-id-name"]),
    fromNumber: direction === "in" ? digitsOf(str(r["caller-id-number"] ?? r["call-orig-from-user"])) : "",
    fromExtension,
    toNumber: direction === "out" ? digitsOf(dialled) : "",
    toExtension,
    transfer,
    parties: partiesOf(r, [fromExtension, toExtension, transfer?.to ?? ""]),
  };
}

/** Extensions named anywhere in a live-call row: users, and devices like sip:102m@277215 (their extension). */
function partiesOf(r: RawLiveCall, known: string[]): string[] {
  const out = new Set(known.filter(isExtension));
  for (const v of Object.values(r as Record<string, unknown>)) {
    const t = str(v);
    const dev = /^(\d{2,6})[a-z]+$/i.exec(t);
    if (dev) out.add(dev[1]);
    for (const m of t.matchAll(/sip:(\d{2,6})[a-z]*@/gi)) out.add(m[1]);
  }
  for (const k of ["call-orig-user", "call-term-user"] as const) {
    const t = str(r[k]);
    if (isExtension(t)) out.add(t);
  }
  return [...out];
}

/**
 * Every call in progress on the domain (v2 `GET /domains/{d}/calls`, the
 * same list parked calls are found in). Cached a few seconds, so a room full
 * of open Inboxes polling it is one request to RingLogix.
 */
export function loadLiveCalls(domain: string): Promise<LiveCall[]> {
  return withCache(`live-calls:${domain}`, 1_500, async () => {
    const { status, data } = await coreApi("GET", `/domains/${encodeURIComponent(domain)}/calls`);
    if (status === 404) return [];
    if (status !== 200) throw new RingLogixError("calls", "list", status, "live calls");
    // RingLogix can list one call twice (once per leg); keep one per call,
    // the later entry, which carries the current state.
    // Every leg's extensions are kept, though.
    const byId = new Map<string, LiveCall>();
    for (const c of (Array.isArray(data) ? (data as RawLiveCall[]) : []).map(toLive)) {
      if (!c) continue;
      const before = byId.get(c.id);
      byId.set(c.id, before ? { ...c, parties: [...new Set([...before.parties, ...c.parties])] } : c);
    }
    return [...byId.values()].sort((a, b) => a.startedAt - b.startedAt);
  });
}
