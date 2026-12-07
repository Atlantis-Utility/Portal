import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, pbxWrite, readList, readOne } from "./write";

/**
 * Extensions (RingLogix "users"), in plain words for the UI.
 *
 * RingLogix keeps queues, auto attendants, park spots and phone-number
 * routes as users too, so each row says what it is (`kind`); the Users
 * section shows people, and the rest have sections of their own. PUT
 * /users/{u} is a partial update and answers 202 (verified 2026-12-02 on a
 * test extension: name, caller ID, time zone, voicemail, PIN).
 */

export type UserKind = "person" | "queue" | "attendant" | "system";

export interface PbxUser {
  user: string;
  kind: UserKind;
  firstName: string;
  lastName: string;
  name: string;
  email: string;
  /** What they sign in to RingLogix's apps with: "105@285177". */
  loginUsername: string;
  role: string;
  department: string;
  site: string;
  timeZone: string;
  callerIdNumber: string;
  callerIdName: string;
  emergencyNumber: string;
  voicemail: boolean;
  voicemailToEmail: boolean;
  ringTimeout: number;
  directoryVisible: boolean;
  presence: string;
  createdAt: string;
}

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const yes = (v: unknown) => v === "yes" || v === true;

export const ROLES = ["Basic User", "Simple User", "Call Center Agent", "Call Center Supervisor", "Office Manager", "Site Manager", "No Portal"];

function toUser(x: Raw, kind: UserKind): PbxUser {
  const firstName = s(x["name-first-name"]);
  const lastName = s(x["name-last-name"]).replace(/^\.$/, "");
  return {
    user: s(x.user),
    kind,
    firstName,
    lastName,
    name: `${firstName} ${lastName}`.replace(/\s+/g, " ").trim(),
    email: s(x.email),
    loginUsername: s(x["login-username"]),
    role: s(x["user-scope"]),
    department: s(x.department),
    site: s(x.site),
    timeZone: s(x["time-zone"]),
    callerIdNumber: s(x["caller-id-number"]),
    callerIdName: s(x["caller-id-name"]),
    emergencyNumber: s(x["caller-id-number-emergency"]),
    voicemail: yes(x["voicemail-enabled"]),
    voicemailToEmail: yes(x["email-send-alert-new-voicemail-enabled"]),
    ringTimeout: Number(x["ring-no-answer-timeout-seconds"]) || 0,
    directoryVisible: yes(x["directory-name-visible-in-list-enabled"]),
    presence: s(x["user-presence-status"]),
    createdAt: s(x["created-datetime"]),
  };
}

/** Which users are queues and attendants on this domain. */
async function nonPeople(domain: string): Promise<{ queues: Set<string>; attendants: Set<string> }> {
  const [q, a] = await Promise.all([
    readList("callqueue", `/domains/${enc(domain)}/callqueues`),
    readList("autoattendant", `/domains/${enc(domain)}/autoattendants`),
  ]);
  return { queues: new Set(q.map((x) => s(x.callqueue))), attendants: new Set(a.map((x) => s(x.user))) };
}

function kindOf(x: Raw, np: { queues: Set<string>; attendants: Set<string> }): UserKind {
  const u = s(x.user);
  if (np.queues.has(u)) return "queue";
  if (np.attendants.has(u)) return "attendant";
  // "No Portal" is only a role (no RingLogix portal login): West Coast ACPS
  // and Sash Door give it to every person. Routes say so by service code.
  const paging = x["user-scope"] === "No Portal" && /^paging\b/i.test(s(x["name-first-name"]));
  if (!/^\d{2,5}$/.test(u) || u === "api" || paging || x.service_code || s(x["service-code"]).startsWith("system-")) return "system";
  return "person";
}

export async function listUsers(domain: string): Promise<PbxUser[]> {
  const [rows, np] = await Promise.all([readList("user", `/domains/${enc(domain)}/users`), nonPeople(domain)]);
  return rows
    .map((x) => toUser(x, kindOf(x, np)))
    .sort((a, b) => a.user.localeCompare(b.user, undefined, { numeric: true }));
}

async function readUserRaw(domain: string, user: string): Promise<Raw | null> {
  return readOne("user", `/domains/${enc(domain)}/users/${enc(user)}`);
}

export async function getUser(domain: string, user: string): Promise<PbxUser | null> {
  const [x, np] = await Promise.all([readUserRaw(domain, user), nonPeople(domain)]);
  return x ? toUser(x, kindOf(x, np)) : null;
}

export interface PbxDevice {
  device: string;
  registered: boolean;
  userAgent: string;
  ip: string;
  registeredAt: string;
}

/** The SIP devices on an extension (desk phones, apps, the portal phone). Never their passwords. */
export async function listDevices(domain: string, user: string): Promise<PbxDevice[]> {
  const rows = await readList("device", `/domains/${enc(domain)}/users/${enc(user)}/devices`);
  return rows.map((d) => ({
    device: s(d.device),
    registered: d["device-sip-registration-state"] === "registered",
    userAgent: s(d["device-sip-registration-user-agent"]),
    ip: s(d["device-sip-registration-ip-address"]),
    registeredAt: s(d["device-sip-registration-datetime"]),
  }));
}

export interface UserPatch {
  firstName?: string;
  lastName?: string;
  email?: string;
  role?: string;
  department?: string;
  timeZone?: string;
  callerIdNumber?: string;
  callerIdName?: string;
  emergencyNumber?: string;
  voicemail?: boolean;
  voicemailToEmail?: boolean;
  ringTimeout?: number;
  directoryVisible?: boolean;
}

const clean = (v: unknown, max = 80) => s(v).replace(/[\r\n"]/g, " ").trim().slice(0, max);
const digits = (v: unknown) => s(v).replace(/\D/g, "");

function fieldsOf(p: UserPatch): Record<string, unknown> {
  const f: Record<string, unknown> = {};
  if (p.firstName !== undefined) {
    if (!clean(p.firstName)) throw new PbxError("A first name is needed.");
    f["name-first-name"] = clean(p.firstName, 40);
  }
  if (p.lastName !== undefined) f["name-last-name"] = clean(p.lastName, 40);
  if (p.email !== undefined) {
    const e = clean(p.email, 200);
    if (e && !e.split(";").every((x) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim()))) throw new PbxError("That email address doesn't look right.");
    f.email = e;
  }
  if (p.role !== undefined) {
    if (!ROLES.includes(p.role)) throw new PbxError("Pick a role from the list.");
    f["user-scope"] = p.role;
  }
  if (p.department !== undefined) f.department = clean(p.department, 40);
  if (p.timeZone !== undefined) f["time-zone"] = clean(p.timeZone, 40);
  if (p.callerIdNumber !== undefined) f["caller-id-number"] = digits(p.callerIdNumber).slice(0, 15);
  if (p.callerIdName !== undefined) f["caller-id-name"] = clean(p.callerIdName, 30);
  if (p.emergencyNumber !== undefined) f["caller-id-number-emergency"] = digits(p.emergencyNumber).slice(0, 15);
  if (p.voicemail !== undefined) f["voicemail-enabled"] = p.voicemail ? "yes" : "no";
  if (p.voicemailToEmail !== undefined) {
    f["email-send-alert-new-voicemail-enabled"] = p.voicemailToEmail ? "yes" : "no";
    f["email-send-alert-new-voicemail-behavior"] = p.voicemailToEmail ? "attnew" : "no";
  }
  if (p.ringTimeout !== undefined) {
    const n = Math.round(Number(p.ringTimeout));
    if (!(n >= 5 && n <= 300)) throw new PbxError("Ring time is 5 to 300 seconds.");
    f["ring-no-answer-timeout-seconds"] = n;
  }
  if (p.directoryVisible !== undefined) f["directory-name-visible-in-list-enabled"] = p.directoryVisible ? "yes" : "no";
  return f;
}

export async function updateUser(ctx: SystemCtx, user: string, patch: UserPatch): Promise<PbxUser> {
  const fields = fieldsOf(patch);
  if (!Object.keys(fields).length) throw new PbxError("Nothing to change.");
  const read = () => readUserRaw(ctx.domain, user);
  const after = await pbxWrite(ctx, {
    resource: "user",
    key: user,
    action: "update",
    summary: `Changed extension ${user}: ${Object.keys(patch).join(", ")}`,
    read: async () => {
      const x = await read();
      if (!x) throw new PbxError(`There's no extension ${user}.`, 404);
      // The PIN is never kept in the log.
      const { ["voicemail-login-pin"]: _pin, ...rest } = x;
      void _pin;
      return rest as Raw;
    },
    write: () => core("PUT", `/domains/${enc(ctx.domain)}/users/${enc(user)}`, fields),
    check: (x) => Object.entries(fields).every(([k, v]) => s(x[k]) === s(v)),
  });
  return toUser(after, "person");
}

/** Sets a new voicemail PIN. Returns nothing: the PIN is shown once by the caller, never stored or logged. */
export async function setVoicemailPin(ctx: SystemCtx, user: string, pin: string): Promise<void> {
  if (!/^\d{4,10}$/.test(pin)) throw new PbxError("A voicemail PIN is 4 to 10 digits.");
  await pbxWrite(ctx, {
    resource: "user",
    key: user,
    action: "update",
    summary: `Reset the voicemail PIN on extension ${user}`,
    read: async () => {
      const x = await readUserRaw(ctx.domain, user);
      if (!x) throw new PbxError(`There's no extension ${user}.`, 404);
      return { pinSet: Boolean(x["voicemail-login-pin"]), matches: s(x["voicemail-login-pin"]) === pin };
    },
    write: () => core("PUT", `/domains/${enc(ctx.domain)}/users/${enc(user)}`, { "voicemail-login-pin": pin }),
    check: (after) => after.matches,
  });
}

/** Deletes an extension outright: its devices, voicemail and rules go with it. */
export async function deleteUser(ctx: SystemCtx, user: string): Promise<void> {
  const existing = await getUser(ctx.domain, user);
  if (!existing) throw new PbxError(`There's no extension ${user}.`, 404);
  if (existing.kind !== "person") throw new PbxError(`Extension ${user} is a ${existing.kind}, not a person; remove it from its own section.`, 409);
  await pbxWrite(ctx, {
    resource: "user",
    key: user,
    action: "delete",
    summary: `Deleted extension ${user} (${existing.name || "no name"})`,
    read: async () => (await readUserRaw(ctx.domain, user)) ? existing : null,
    write: () => core("DELETE", `/domains/${enc(ctx.domain)}/users/${enc(user)}`),
    check: (after) => after === null,
  });
}
