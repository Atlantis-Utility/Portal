import "server-only";
import { PbxError } from "./guard";
import { readList, readOne } from "./write";

/**
 * Auto attendants (phone menus), read-only.
 *
 * Reading works: GET /users/{aa}/autoattendants/{prompt} gives the greeting
 * and each key. Writing does not: on 2026-12-02, POST and PUT with menus in
 * every shape the docs give (nested `auto-attendant`, flat, synchronous,
 * full body) all answered 202 and stored nothing, on a test attendant. So
 * menus are shown here and changed in RingLogix's portal until RingLogix
 * says what their API wants.
 *
 * The greeting's `file-access-url` is a signed link that plays without a
 * login, so it only ever goes through /api/pbx/attendants/.../audio.
 */

export interface MenuKey {
  key: string;
  description: string;
  application: string;
  to: string;
  /** A key that opens another menu. */
  submenu: MenuTier | null;
}
export interface MenuTier {
  keys: MenuKey[];
  noKeyPress: string;
  invalidKey: string;
  dialByExtension: { three: boolean; four: boolean; five: boolean };
}
export interface Attendant {
  user: string;
  name: string;
  prompt: string;
  schedules: string[];
}
export interface AttendantDetail extends Attendant {
  greeting: { script: string; voice: string; seconds: number; source: string; hasAudio: boolean } | null;
  menu: MenuTier;
}

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "*", "#"];

export async function listAttendants(domain: string): Promise<Attendant[]> {
  const rows = await readList("autoattendant", `/domains/${enc(domain)}/autoattendants`);
  return rows
    .map((a) => ({ user: s(a.user), name: s(a["attendant-name"]), prompt: s(a["starting-prompt"]), schedules: Array.isArray(a.timeframes) ? (a.timeframes as unknown[]).map(String) : [] }))
    .sort((a, b) => a.user.localeCompare(b.user, undefined, { numeric: true }));
}

function tier(t: Raw | undefined): MenuTier {
  const x = t ?? {};
  return {
    keys: KEYS.filter((k) => x[`option-${k}`]).map((k) => {
      const o = x[`option-${k}`] as Raw;
      return {
        key: k,
        description: s(o.description).replace(/^AA designer:\s*/i, ""),
        application: s(o["destination-application"]),
        to: s(o["destination-user"]),
        submenu: o["auto-attendant"] ? tier(o["auto-attendant"] as Raw) : null,
      };
    }),
    noKeyPress: s(x["no-key-press"]),
    invalidKey: s(x["unassigned-key-press"]),
    dialByExtension: { three: x["3-digit-dial-by-extension"] === "yes", four: x["4-digit-dial-by-extension"] === "yes", five: x["5-digit-dial-by-extension"] === "yes" },
  };
}

async function readMenu(domain: string, user: string, prompt: string): Promise<Raw | null> {
  if (!/^[\w-]{1,40}$/.test(prompt)) throw new PbxError("That menu doesn't exist.", 404);
  return readOne("autoattendant", `/domains/${enc(domain)}/users/${enc(user)}/autoattendants/${enc(prompt)}`);
}

export async function getAttendant(domain: string, user: string): Promise<AttendantDetail> {
  const a = (await listAttendants(domain)).find((x) => x.user === user);
  if (!a) throw new PbxError(`Extension ${user} isn't an auto attendant.`, 404);
  const m = await readMenu(domain, user, a.prompt);
  const audio = (m?.audio && !Array.isArray(m.audio) ? m.audio : null) as Raw | null;
  return {
    ...a,
    greeting: audio
      ? { script: s(audio["file-script-text"]).replace(/;[.,]*\s*/g, " ").replace(/\s+/g, " ").trim(), voice: s(audio["text-to-speech-voice-id"]), seconds: Number(audio["file-duration-seconds"]) || 0, source: s(audio["file-source"]), hasAudio: Boolean(audio["file-access-url"]) }
      : null,
    menu: tier(m?.["auto-attendant"] as Raw | undefined),
  };
}

/** The greeting's signed URL, for the audio route only. */
export async function greetingUrl(domain: string, user: string): Promise<string | null> {
  const a = (await listAttendants(domain)).find((x) => x.user === user);
  if (!a) return null;
  const m = await readMenu(domain, user, a.prompt);
  const audio = (m?.audio && !Array.isArray(m.audio) ? m.audio : null) as Raw | null;
  const url = s(audio?.["file-access-url"]);
  return /^https:\/\/[\w.-]+\.ringlogix\.com\//.test(url) ? url : null;
}
