import "server-only";
import { randomUUID } from "crypto";
import { createServiceRoleClient } from "./supabase/server";
import { withCache, invalidate } from "./server-cache";
import { sendEmailAs } from "./email/resend";

/**
 * Fax, through HumbleFax (api.humblefax.com). Our fax numbers are forwarded
 * there, so every fax in or out - from a fax machine or by email - is in
 * HumbleFax, whichever way it was sent.
 *
 * It is ONE reseller account holding many customers' numbers, so what an
 * account sees is decided here, never by HumbleFax: `fax_numbers` says which
 * numbers belong to which portal account, and every list, download and send
 * is checked against that.
 *
 * Basic auth with the access key and secret. More than 5 requests a second
 * blocks our IP for a minute, so detail reads go one at a time.
 */

const BASE = "https://api.humblefax.com";

export class FaxError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

export const faxConfigured = () => Boolean(process.env.HUMBLEFAX_ACCESS_KEY && process.env.HUMBLEFAX_SECRET_KEY);

function auth() {
  if (!faxConfigured()) throw new FaxError("Fax isn't set up (no HumbleFax keys).", 503);
  return "Basic " + Buffer.from(`${process.env.HUMBLEFAX_ACCESS_KEY}:${process.env.HUMBLEFAX_SECRET_KEY}`).toString("base64");
}

// Keep under HumbleFax's 5-a-second limit across everything this server does.
let chain: Promise<unknown> = Promise.resolve();
function paced<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(() => new Promise((r) => setTimeout(r, 230)), () => new Promise((r) => setTimeout(r, 230)));
  return run;
}

async function hf(path: string, init: RequestInit = {}): Promise<Record<string, unknown>> {
  const res = await paced(() => fetch(BASE + path, { ...init, headers: { Authorization: auth(), ...(init.headers ?? {}) }, cache: "no-store" }));
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok || body.result === "error") {
    const msg = typeof body.message === "string" ? body.message : typeof body.error === "string" ? body.error : text.slice(0, 200);
    throw new FaxError(`Fax service: ${msg || `answered ${res.status}`}`, res.status === 429 ? 429 : res.status >= 500 ? 502 : 400);
  }
  return (body.data ?? {}) as Record<string, unknown>;
}

/** 11 digits, 1 first: HumbleFax's form of a US number. */
export function faxNumber(raw: string): string {
  const d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 10) return `1${d}`;
  if (d.length === 11 && d.startsWith("1")) return d;
  return "";
}

// ── Which numbers an account has ─────────────────────────────────────────

/** "ipfax": sends by email-to-fax through the phone system; nothing to read back. */
export type FaxProvider = "humblefax" | "ipfax";
export interface AccountFaxNumber { number: string; label: string; provider: FaxProvider }
interface FaxNumberRow extends AccountFaxNumber { senderEmail: string }

async function faxNumberRows(accountId: string): Promise<FaxNumberRow[]> {
  const db = createServiceRoleClient();
  const full = await db.from("fax_numbers").select("number, label, provider, sender_email").eq("account_id", accountId).order("number");
  let data: Array<Record<string, unknown>> | null = full.data;
  let error = full.error;
  // Before migration-fax-ipfax.sql: every number is the fax service's.
  if (error && /provider|sender_email/.test(error.message)) ({ data, error } = await db.from("fax_numbers").select("number, label").eq("account_id", accountId).order("number"));
  if (error) {
    if (/fax_numbers/.test(error.message)) throw new FaxError("Fax needs supabase/migration-fax.sql run first.", 503);
    throw new FaxError(error.message, 500);
  }
  return (data ?? []).map((r) => ({
    number: String(r.number),
    label: String(r.label ?? ""),
    provider: r.provider === "ipfax" ? "ipfax" : "humblefax",
    senderEmail: String(r.sender_email ?? ""),
  }));
}

/** The account's fax numbers, as the browser may see them. */
export async function faxNumbersFor(accountId: string): Promise<AccountFaxNumber[]> {
  return (await faxNumberRows(accountId)).map(({ number, label, provider }) => ({ number, label, provider }));
}

// ── Faxes ────────────────────────────────────────────────────────────────

export interface Fax {
  id: string;
  direction: "in" | "out";
  /** ms since epoch. */
  at: number;
  /** "success", "failure", "in progress", "partial fax received"… */
  status: string;
  ourNumber: string;
  /** The other side: the sender of an incoming fax, the recipients of a sent one. */
  remote: string[];
  remoteName: string;
  pages: number;
  subject: string;
  /** Sent from the portal: by whom. Sent by email: the address. */
  sentBy: string;
  source: string;
  recipients?: Recipient[];
  /** The latest failed call's reason, while retrying or after failing. */
  lastError?: string;
  /** The tag the portal sent it with (fax_sends.uuid). */
  tag?: string;
  /** Sent by email-to-fax: no copy or delivery result to show here. */
  byEmail?: boolean;
  /** Files sent, for email-to-fax sends. */
  files?: string[];
}

/** One recipient of a sent fax, and every call HumbleFax made to them. */
export interface Recipient {
  number: string;
  status: string;
  calls: Array<{ at: number; status: string; pagesSent: number; reason: string; seconds: number }>;
}

type Raw = Record<string, unknown>;
// HumbleFax sometimes sends a status as a one-item array.
const str = (v: unknown): string => (Array.isArray(v) ? str(v[0]) : v === null || v === undefined || v === false ? "" : String(v));

function recipientOf(r: Raw): Recipient {
  // `attempts` is a list of attempts, or (in their docs) a single one.
  const attempts = (Array.isArray(r.attempts) ? r.attempts : r.attempts ? [r.attempts] : []) as Raw[];
  const calls = attempts.flatMap((a) => (Array.isArray(a.calls) ? a.calls : []) as Raw[]).map((c) => ({
    at: Number(c.timeStart) * 1000 || 0,
    status: str(c.status),
    pagesSent: Number(c.pagesSent) || 0,
    reason: str(c.failureReason) || str(c.error),
    seconds: Number(c.transmissionTime) || Math.max(0, Number(c.timeStop) - Number(c.timeStart)) || 0,
  }));
  return { number: str(r.toNumber), status: str(r.status), calls: calls.sort((a, b) => (a.at || Infinity) - (b.at || Infinity)) };
}

function incoming(f: Raw): Fax {
  return {
    id: str(f.id),
    direction: "in",
    at: Number(f.time) * 1000,
    status: str(f.status) || "success",
    ourNumber: str(f.toNumber),
    remote: [str(f.fromNumber)].filter(Boolean),
    remoteName: str(f.fromNameAddressBook) || str(f.fromNameIdentity),
    pages: Number(f.numPages) || 0,
    subject: "",
    sentBy: "",
    source: "",
  };
}

function outgoing(f: Raw): Fax {
  const recipients = ((Array.isArray(f.recipients) ? f.recipients : []) as Raw[]).map(recipientOf);
  const inProgress = Number(f.numInProgress) > 0;
  const failed = Number(f.numFailures) > 0;
  const ok = Number(f.numSuccesses) > 0;
  return {
    id: str(f.id),
    direction: "out",
    at: Number(f.timestamp) * 1000,
    status: inProgress ? "in progress" : failed && ok ? "partly sent" : failed ? "failure" : str(f.status) || "success",
    ourNumber: str(f.fromNumber),
    remote: recipients.map((r) => r.number),
    remoteName: "",
    pages: Number(f.numPages) || 0,
    subject: str(f.subject),
    sentBy: str(f.senderEmail),
    source: str(f.source),
    recipients,
    lastError: recipients.flatMap((r) => r.calls).filter((c) => c.reason).sort((a, b) => b.at - a.at)[0]?.reason ?? "",
    tag: str(f.uuid),
  };
}

const span = (days: number) => {
  const now = Math.floor(Date.now() / 1000);
  return `timeFrom=${now - days * 86400}&timeTo=${now}`;
};

async function incomingFor(number: string, days: number): Promise<Fax[]> {
  return withCache(`fax:in:${number}:${days}`, 20_000, async () => {
    const d = await hf(`/incomingFaxes?${span(days)}&toNumber=${number}`);
    return ((d.incomingFaxes ?? []) as Raw[]).map(incoming);
  });
}

/** Sent faxes that have finished: they don't change, so they're read once. */
const settled = new Map<string, Fax>();

async function sentDetail(id: string): Promise<Fax> {
  const done = settled.get(id);
  if (done) return { ...done };
  return withCache(`fax:sent:${id}`, 10_000, async () => {
    const d = await hf(`/sentFax/${encodeURIComponent(id)}`);
    const fax = outgoing((d.sentFax ?? {}) as Raw);
    if (fax.status !== "in progress") {
      if (settled.size > 5000) settled.clear();
      settled.set(id, fax);
    }
    return { ...fax };
  });
}

const MAX_SENT_DETAILS = 60;

async function sentFor(number: string, days: number): Promise<Fax[]> {
  const ids = await withCache(`fax:out:${number}:${days}`, 20_000, async () => {
    const d = await hf(`/sentFaxes?${span(days)}&fromNumber=${number}`);
    return ((d.sentFaxIds ?? []) as unknown[]).map(str);
  });
  const out: Fax[] = [];
  for (const id of ids.slice(0, MAX_SENT_DETAILS)) out.push(await sentDetail(id));
  return out;
}

/** What the portal sent from an email-to-fax number: the only record there is. */
async function emailSendsFor(accountId: string, number: string, days: number): Promise<Fax[]> {
  const db = createServiceRoleClient();
  const since = new Date(Date.now() - days * 86400_000).toISOString();
  const { data, error } = await db.from("fax_sends").select("uuid, to_numbers, sent_by_name, created_at, subject, file_names")
    .eq("account_id", accountId).eq("from_number", number).gte("created_at", since).order("created_at", { ascending: false }).limit(500);
  if (error) return [];
  return (data ?? []).map((r) => ({
    id: String(r.uuid),
    direction: "out" as const,
    at: Date.parse(String(r.created_at)) || 0,
    status: "submitted",
    ourNumber: number,
    remote: (r.to_numbers as string[] | null) ?? [],
    remoteName: "",
    pages: 0,
    subject: String(r.subject ?? ""),
    sentBy: String(r.sent_by_name ?? ""),
    source: "portal",
    tag: String(r.uuid),
    byEmail: true,
    files: (r.file_names as string[] | null) ?? [],
  }));
}

/** Who in the portal sent which fax (HumbleFax only knows "the API"). */
async function portalSenders(accountId: string): Promise<Map<string, string>> {
  const db = createServiceRoleClient();
  const { data } = await db.from("fax_sends").select("uuid, sent_by_name").eq("account_id", accountId).order("created_at", { ascending: false }).limit(1000);
  return new Map((data ?? []).map((r) => [String(r.uuid), String(r.sent_by_name ?? "")]));
}

export async function listFaxes(accountId: string, days: number): Promise<{ numbers: AccountFaxNumber[]; faxes: Fax[]; truncated: boolean }> {
  const numbers = await faxNumbersFor(accountId);
  const faxes: Fax[] = [];
  let truncated = false;
  for (const n of numbers) {
    if (n.provider === "ipfax") { faxes.push(...(await emailSendsFor(accountId, n.number, days))); continue; }
    faxes.push(...(await incomingFor(n.number, days)));
    const sent = await sentFor(n.number, days);
    if (sent.length >= MAX_SENT_DETAILS) truncated = true;
    faxes.push(...sent);
  }
  if (faxes.some((f) => f.tag)) {
    const senders = await portalSenders(accountId);
    for (const f of faxes) {
      const name = f.tag ? senders.get(f.tag) : undefined;
      if (name) { f.sentBy = name; f.source = "portal"; }
    }
  }
  faxes.sort((a, b) => b.at - a.at);
  return { numbers, faxes, truncated };
}

// ── One fax, for the PDF ─────────────────────────────────────────────────

/** A fax's PDF, only if it went to or from one of this account's numbers. */
export async function faxPdf(accountId: string, direction: "in" | "out", id: string): Promise<Response> {
  if (!/^\d{1,20}$/.test(id)) throw new FaxError("No such fax.", 404);
  const numbers = new Set((await faxNumbersFor(accountId)).map((n) => n.number));
  const d = await hf(direction === "in" ? `/incomingFax/${id}` : `/sentFax/${id}`);
  const f = (direction === "in" ? d.incomingFax : d.sentFax) as Raw | undefined;
  const ours = direction === "in" ? str(f?.toNumber) : str(f?.fromNumber);
  if (!f || !numbers.has(ours)) throw new FaxError("No such fax.", 404);
  const res = await paced(() => fetch(`${BASE}/${direction === "in" ? "incomingFax" : "sentFax"}/${id}/download`, { headers: { Authorization: auth() }, cache: "no-store" }));
  if (!res.ok || !res.body) throw new FaxError(`The fax service wouldn't hand over the fax (${res.status}).`);
  return res;
}

// ── Sending ──────────────────────────────────────────────────────────────

export const MAX_FAX_BYTES = 4 * 1024 * 1024; // Vercel refuses request bodies over 4.5 MB
export const FAX_TYPES = /\.(pdf|docx?|xlsx?|pptx?|txt|rtf|odt|jpe?g|png|gif|tiff?)$/i;

export interface SendInput {
  from: string;
  to: string[];
  files: File[];
  toName?: string;
  subject?: string;
  message?: string;
  cover: boolean;
}

export async function sendFax(actor: { accountId: string; email: string; name: string }, input: SendInput): Promise<{ id: string }> {
  const numbers = await faxNumberRows(actor.accountId);
  const from = faxNumber(input.from) || numbers[0]?.number || "";
  if (!numbers.some((n) => n.number === from)) throw new FaxError("That isn't one of your fax numbers.", 400);
  const to = [...new Set(input.to.map(faxNumber))];
  if (!to.length || to.some((n) => !n)) throw new FaxError("Enter a 10-digit US or Canadian fax number.", 400);
  if (to.length > 3) throw new FaxError("A fax goes to 3 numbers at most.", 400);
  if (!input.files.length && !input.cover) throw new FaxError("Attach a document, or send a cover page.", 400);
  const total = input.files.reduce((n, f) => n + f.size, 0);
  if (total > MAX_FAX_BYTES) throw new FaxError("Attachments can be 4 MB at most in all.", 413);
  for (const f of input.files) if (!FAX_TYPES.test(f.name)) throw new FaxError(`${f.name}: send a PDF, Word document or image.`, 415);

  const uuid = randomUUID();
  const line = numbers.find((n) => n.number === from)!;
  if (line.provider === "ipfax") return sendByEmail(actor, line, to, input, uuid);
  const json: Record<string, unknown> = {
    recipients: to.map(Number),
    fromNumber: Number(from),
    includeCoversheet: input.cover,
    uuid,
    // HumbleFax's defaults don't apply here: without these it refuses the fax.
    pageSize: "Letter",
    resolution: "Fine",
  };
  if (input.cover) {
    if (input.toName?.trim()) json.toName = input.toName.trim().slice(0, 200);
    if (input.subject?.trim()) json.subject = input.subject.trim().slice(0, 1000);
    if (input.message?.trim()) json.message = input.message.trim().slice(0, 9000);
    json.fromName = actor.name.slice(0, 200);
  }
  const form = new FormData();
  form.append("jsonData", JSON.stringify(json));
  input.files.forEach((f, i) => form.append(`${i + 1}-${f.name.replace(/[^\w.\- ]/g, "_")}`, f, f.name));

  const d = await hf("/quickSendFax", { method: "POST", body: form });
  const sent = (d.sentFax ?? d) as Raw;
  const id = str(sent.id);

  const db = createServiceRoleClient();
  await db.from("fax_sends").insert({
    account_id: actor.accountId,
    uuid,
    hf_id: id || null,
    from_number: from,
    to_numbers: to,
    sent_by_email: actor.email,
    sent_by_name: actor.name,
  });
  invalidate(`fax:out:${from}:`);
  return { id };
}

/**
 * Email-to-fax through the phone system's IP fax: one email per recipient to
 * <number>@ipfax.net, from the fax account's own address (anything else is
 * refused). The body becomes the cover sheet; the subject isn't sent. Whether
 * it went through is only reported by email to that address.
 */
async function sendByEmail(
  actor: { accountId: string; email: string; name: string },
  line: FaxNumberRow,
  to: string[],
  input: SendInput,
  uuid: string,
): Promise<{ id: string }> {
  if (!line.senderEmail) throw new FaxError("This fax number isn't fully set up yet. Ask an administrator.", 503);
  const attachments = await Promise.all(input.files.map(async (f) => ({
    filename: f.name.replace(/[^\w.\- ]/g, "_"),
    content: Buffer.from(await f.arrayBuffer()).toString("base64"),
  })));
  const cover = input.cover
    ? [
        input.toName?.trim() && `To: ${input.toName.trim().slice(0, 200)}`,
        `From: ${actor.name.slice(0, 200)}`,
        input.subject?.trim() && `Re: ${input.subject.trim().slice(0, 1000)}`,
        input.message?.trim() && `\n${input.message.trim().slice(0, 9000)}`,
      ].filter(Boolean).join("\n")
    : "";
  const from = line.label ? `${line.label.replace(/[<>"]/g, "")} <${line.senderEmail}>` : line.senderEmail;
  const sent: string[] = [];
  for (const n of to) {
    try {
      await sendEmailAs({ from, to: `${n}@ipfax.net`, subject: input.subject?.trim() || "Fax", text: cover, attachments });
      sent.push(n);
    } catch (err) {
      console.error("[fax:ipfax] send failed", err);
      if (!sent.length) throw new FaxError("The fax service didn't accept the fax. Try again in a minute.", 502);
      break;
    }
  }
  const db = createServiceRoleClient();
  const row = {
    account_id: actor.accountId, uuid, hf_id: null, from_number: line.number, to_numbers: sent,
    sent_by_email: actor.email, sent_by_name: actor.name,
    subject: input.subject?.trim().slice(0, 1000) ?? "", file_names: input.files.map((f) => f.name),
  };
  const { error } = await db.from("fax_sends").insert(row);
  if (error && /subject|file_names/.test(error.message)) {
    const { subject: _s, file_names: _f, ...old } = row;
    void _s; void _f;
    await db.from("fax_sends").insert(old);
  }
  if (sent.length < to.length) throw new FaxError(`Sent to ${sent.map((n) => n.slice(1)).join(", ")} only. The rest didn't go: try them again.`, 502);
  return { id: uuid };
}
