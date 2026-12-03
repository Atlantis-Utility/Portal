import "server-only";
import { audioBody, listAudio, type AudioFile, type AudioInput } from "./audio";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, ok, pbxWrite, readList, readOne, refused } from "./write";

/**
 * Auto attendants (phone menus): greeting, dial-pad keys, what a wrong key
 * or no key does, dial-by-extension.
 *
 * A menu is an extension on its own dial plan ("<domain>_<ext>"), and its
 * keys are dial rules there ("Prompt_801002.Case_3"). GET/PUT
 * /users/{aa}/autoattendants/{prompt} read and write them; verified
 * 2026-12-03 on a test menu: PUT merges (keys left out stay), an option with
 * `remove: "yes"` deletes that key, and POST /autoattendants creates one,
 * provided the extension's `dial-plan` is its own plan first (on the
 * company plan, writes were accepted but never readable: why the first
 * tests on 2026-12-02 looked like "writes are ignored"). The menu's greeting
 * is the extension's greeting at index = the prompt's number.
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

export type KeyAction = "extension" | "queue" | "menu" | "voicemail" | "hangup";
export interface KeyInput {
  key: string;
  action: KeyAction | "off";
  to?: string;
  /** Write this dial-rule application as is (undo puts back exactly what was there). */
  application?: string;
  description?: string;
}
export interface MenuInput {
  keys?: KeyInput[];
  invalidKey?: string;
  noKeyPress?: string;
  dialByExtension?: { three?: boolean; four?: boolean; five?: boolean };
}

const FAIL = /^(repeat|hangup|option-[0-9*#])$/;
const APP: Record<KeyAction, string> = { extension: "to-user-residential", queue: "to-user-residential", menu: "to-user-residential", voicemail: "to-voicemail-residential", hangup: "hangup" };
const strip = (d: string) => d.replace(/^(\s*(API AA Builder|AA designer):\s*)+/i, "").trim();

async function findAttendant(domain: string, user: string): Promise<Attendant> {
  const a = (await listAttendants(domain)).find((x) => x.user === user);
  if (!a) throw new PbxError(`Extension ${user} isn't an auto attendant.`, 404);
  return a;
}

function optionOf(k: KeyInput): Raw {
  const to = s(k.to).trim();
  const application = k.application || APP[k.action as KeyAction];
  if (!application) throw new PbxError(`Key ${k.key}: pick what it does.`);
  if (application !== "hangup" && !/^[\w.@-]{2,40}$/.test(to)) throw new PbxError(`Key ${k.key}: pick where it goes.`);
  const what = k.action === "voicemail" ? `voicemail ${to}` : k.action === "hangup" ? "hang up" : `${k.action === "queue" ? "queue" : k.action === "menu" ? "menu" : "user"} ${to}`;
  return { "destination-application": application, "destination-user": application === "hangup" ? "" : to, description: strip(k.description ?? "") || `press ${k.key} for ${what}` };
}

const sigKeys = (m: MenuTier) => m.keys.map((k) => `${k.key}:${k.application}:${k.to}`).sort().join(",");

/** Changes a menu's keys and settings. Keys left out stay as they are. */
export async function updateMenu(ctx: SystemCtx, user: string, input: MenuInput): Promise<MenuTier> {
  const a = await findAttendant(ctx.domain, user);
  const path = `/domains/${enc(ctx.domain)}/users/${enc(user)}/autoattendants/${enc(a.prompt)}`;
  const current = tier((await readMenu(ctx.domain, user, a.prompt))?.["auto-attendant"] as Raw | undefined);
  const t: Raw = {};
  const want = new Map(current.keys.map((k) => [k.key, `${k.key}:${k.application}:${k.to}`]));
  for (const k of input.keys ?? []) {
    if (!KEYS.includes(k.key)) throw new PbxError("That isn't a key on the dial pad.");
    const had = current.keys.find((x) => x.key === k.key);
    if (k.action === "off") {
      if (had) { t[`option-${k.key}`] = { remove: "yes", "destination-application": had.application || "to-user" }; want.delete(k.key); }
      continue;
    }
    const o = optionOf(k);
    t[`option-${k.key}`] = o;
    want.set(k.key, `${k.key}:${o["destination-application"]}:${o["destination-user"]}`);
  }
  if (input.invalidKey !== undefined) { if (!FAIL.test(input.invalidKey)) throw new PbxError("Pick what a wrong key does."); t["unassigned-key-press"] = input.invalidKey; }
  if (input.noKeyPress !== undefined) { if (!FAIL.test(input.noKeyPress)) throw new PbxError("Pick what happens when no key is pressed."); t["no-key-press"] = input.noKeyPress; }
  if (input.dialByExtension) {
    const dx = input.dialByExtension;
    if (dx.three !== undefined) t["3-digit-dial-by-extension"] = dx.three ? "yes" : "no";
    if (dx.four !== undefined) t["4-digit-dial-by-extension"] = dx.four ? "yes" : "no";
    if (dx.five !== undefined) t["5-digit-dial-by-extension"] = dx.five ? "yes" : "no";
  }
  if (!Object.keys(t).length) throw new PbxError("Nothing to change.");
  const target = [...want.values()].sort().join(",");
  return pbxWrite(ctx, {
    resource: "menu",
    key: user,
    action: "update",
    summary: `Changed the menu ${user} (${a.name})`,
    read: async () => tier((await readMenu(ctx.domain, user, a.prompt))?.["auto-attendant"] as Raw | undefined),
    write: () => core("PUT", path, { "attendant-name": a.name, "auto-attendant": t }),
    check: (m) =>
      sigKeys(m) === target &&
      (input.invalidKey === undefined || m.invalidKey === input.invalidKey) &&
      (input.noKeyPress === undefined || m.noKeyPress === input.noKeyPress) &&
      (!input.dialByExtension || ((input.dialByExtension.three === undefined || m.dialByExtension.three === input.dialByExtension.three) && (input.dialByExtension.four === undefined || m.dialByExtension.four === input.dialByExtension.four))),
  });
}

/** Puts a menu back to exactly an earlier state (for undo). */
export async function restoreMenu(ctx: SystemCtx, user: string, to: MenuTier): Promise<MenuTier> {
  const now = tier((await readMenu(ctx.domain, user, (await findAttendant(ctx.domain, user)).prompt))?.["auto-attendant"] as Raw | undefined);
  const keys: KeyInput[] = [
    ...to.keys.filter((k) => !k.submenu).map((k) => ({ key: k.key, action: "extension" as const, to: k.to, application: k.application, description: k.description })),
    ...now.keys.filter((k) => !to.keys.some((x) => x.key === k.key)).map((k) => ({ key: k.key, action: "off" as const })),
  ];
  return updateMenu(ctx, user, { keys, invalidKey: to.invalidKey || undefined, noKeyPress: to.noKeyPress || undefined, dialByExtension: { three: to.dialByExtension.three, four: to.dialByExtension.four, five: to.dialByExtension.five } });
}

/** The menu greeting: the extension's greeting at the prompt's number. */
export async function menuGreeting(domain: string, user: string): Promise<{ index: number; file: AudioFile | null }> {
  const a = await findAttendant(domain, user);
  const index = Number(a.prompt.replace(/\D/g, ""));
  const file = (await listAudio(domain, "greeting", user)).find((f) => f.index === index) ?? null;
  return { index, file };
}

export async function setMenuGreeting(ctx: SystemCtx, user: string, input: AudioInput): Promise<AudioFile> {
  const { index, file } = await menuGreeting(ctx.domain, user);
  if (!index) throw new PbxError("Can't tell where this menu keeps its greeting.");
  const base = `/domains/${enc(ctx.domain)}/users/${enc(user)}/greetings`;
  const payload = audioBody(input, file ? undefined : index);
  const after = await pbxWrite(ctx, {
    resource: "menugreeting",
    key: `${user}:${index}`,
    action: file ? "update" : "create",
    summary: `Changed the greeting on the menu ${user}`,
    read: async () => (await listAudio(ctx.domain, "greeting", user)).find((f) => f.index === index) ?? null,
    write: () => (file ? core("PUT", `${base}/${index}`, payload) : core("POST", base, payload)),
    check: (f) => f !== null && (Boolean(input.file) || f.script === s(payload.script).trim()),
  });
  return after as AudioFile;
}

/** A new menu on a new extension. */
export async function createAttendant(ctx: SystemCtx, input: { user: string; name: string; keys?: KeyInput[] }): Promise<Attendant> {
  const user = s(input.user).trim();
  const name = s(input.name).replace(/[\r\n"]/g, " ").trim().slice(0, 40);
  if (!/^\d{3,4}$/.test(user)) throw new PbxError("A menu's extension is 3 or 4 digits.");
  if (!name) throw new PbxError("Give the menu a name.");
  if (await readOne("user", `/domains/${enc(ctx.domain)}/users/${enc(user)}`)) throw new PbxError(`Extension ${user} is already taken.`, 409);
  const plan = `${ctx.domain}_${user}`;
  const u = await core("POST", `/domains/${enc(ctx.domain)}/users`, {
    synchronous: "yes", user, "name-first-name": name, "name-last-name": "Auto Attendant", email: ctx.by, "user-scope": "Basic User",
    "voicemail-enabled": "no", "directory-name-visible-in-list-enabled": "no",
  });
  if (!ok(u.status)) refused("user", "create", u);
  try {
    // Its own dial plan first: that's where the keys live.
    const p = await core("PUT", `/domains/${enc(ctx.domain)}/users/${enc(user)}`, { "dial-plan": plan });
    if (!ok(p.status)) refused("user", "update", p);
    const t: Raw = { "unassigned-key-press": "repeat", "no-key-press": "repeat", "3-digit-dial-by-extension": "yes", "4-digit-dial-by-extension": "no", "5-digit-dial-by-extension": "no" };
    for (const k of input.keys ?? []) if (k.action !== "off") t[`option-${k.key}`] = optionOf(k);
    const after = await pbxWrite(ctx, {
      resource: "menu",
      key: user,
      action: "create",
      summary: `Created the menu ${user} (${name})`,
      read: async () => (await listAttendants(ctx.domain)).find((x) => x.user === user) ?? null,
      write: () => core("POST", `/domains/${enc(ctx.domain)}/autoattendants`, { "attendant-name": name, user, "time-frame": "*", "auto-attendant": t }),
      check: (x) => x !== null,
    });
    return after as Attendant;
  } catch (err) {
    await core("DELETE", `/domains/${enc(ctx.domain)}/users/${enc(user)}`).catch(() => null);
    throw err;
  }
}

/** Deletes a menu and the extension it lives on. */
export async function deleteAttendant(ctx: SystemCtx, user: string): Promise<void> {
  const a = await findAttendant(ctx.domain, user);
  await pbxWrite(ctx, {
    resource: "menu",
    key: user,
    action: "delete",
    summary: `Deleted the menu ${user} (${a.name})`,
    read: async () => (await listAttendants(ctx.domain)).find((x) => x.user === user) ?? null,
    write: async () => {
      const res = await core("DELETE", `/domains/${enc(ctx.domain)}/users/${enc(user)}/autoattendants/${enc(a.prompt)}`);
      if (ok(res.status)) await core("DELETE", `/domains/${enc(ctx.domain)}/users/${enc(user)}`);
      return res;
    },
    check: (x) => x === null,
  });
}
