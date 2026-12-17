import "server-only";
import { coreApi, createDevice, RingLogixError } from "@/lib/ringlogix";

/**
 * Setting up a person and their desk phone from one form.
 *
 * One submit can:
 *   1. create the extension (v2 `POST /domains/{d}/users`): name, email,
 *      role, caller ID, time zone, voicemail and its PIN, voicemail to email.
 *      Voicemail answers when nobody does by itself; no answer rule needed.
 *   2. add a SIP device on it for the phone: the bare extension ("198") for
 *      a new person, else the next free "<ext><letter>" ("102a"), so a second
 *      phone rings alongside the first and never takes over another login;
 *   3. register the phone by MAC (v2 `/domains/{d}/phones`, RingLogix "NDP"):
 *      model and line 1 = that device;
 *   4. lay out its buttons with RingLogix's button builder (v2
 *      `/domains/{d}/phoneconfiguration`, the same thing their portal edits):
 *      key 1 the line, then park keys (710-712), then busy-lamp keys for
 *      colleagues, the layout our existing phones have.
 * The phone fetches all of it when it boots.
 * Anything that fails undoes the steps before it, so a refused submit
 * leaves the phone system as it was.
 *
 * Entries the portal made say so in `notes` ("Portal · device 198 · …"),
 * which is how removing one knows the device is ours to delete. Phones set
 * up in RingLogix's own portal are listed but never touched, except:
 *
 * Replacing a phone (replaceDeskPhone) copies an existing phone's entry
 * and button layout onto a new MAC, same lines and devices, so the new
 * phone comes up exactly like the old one ("Portal · replaces <mac> · …").
 * The old entry stays until it's retired (retireDeskPhone), which deletes
 * only the old MAC's entry and layout, never the devices both share.
 *
 * Whether a factory-fresh phone finds RingLogix by itself (Yealink's
 * redirect service, RPS) is not known yet; `lastFetched` is the test: it
 * fills in the moment the phone pulls its config.
 */

export class ProvisioningError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "ProvisioningError";
  }
}

export interface DeskPhone {
  mac: string;
  model: string;
  /** Line 1's device ("102a") and the extension it belongs to. */
  device: string;
  extension: string;
  /** When the phone last pulled its config; null if it never has. */
  lastFetched: string | null;
  registered: boolean;
  /** When its line 1 last signed in (by any phone on that line); null if never. */
  lastOnline: string | null;
  createdAt: string | null;
  /** Set up from the portal (so the portal may remove it). */
  byPortal: boolean;
  serial: string;
  by: string;
  /** Extensions shown as busy-lamp keys. */
  keys: string[];
  /** Park spots on keys ("710"). */
  parks: string[];
  /** Every line's device, in order ("1101", "1101a"…). */
  lines: string[];
  /** The MAC this phone was set up to replace, if it was. */
  replaces: string;
  /** The MAC of the phone that replaces this one, if any. */
  replacedBy: string;
}

const enc = encodeURIComponent;
const NOTE = "Portal";
const ok = (s: number) => s >= 200 && s < 300;

/** "80:5E:C0-12.34ab" → "805ec01234ab"; null unless it's 12 hex digits. */
export function normalizeMac(input: string): string | null {
  const mac = String(input ?? "").toLowerCase().replace(/[^0-9a-f]/g, "");
  return mac.length === 12 ? mac : null;
}

function noteOf(device: string, serial: string, by: string): string {
  return [NOTE, `device ${device}`, serial && `serial ${serial}`, by && `by ${by}`].filter(Boolean).join(" · ");
}

function readNote(notes: string): { byPortal: boolean; device: string; serial: string; by: string; replaces: string } {
  const parts = String(notes ?? "").split(" · ");
  const byPortal = parts[0] === NOTE;
  const get = (k: string) => parts.find((p) => p.startsWith(`${k} `))?.slice(k.length + 1) ?? "";
  return { byPortal, device: byPortal ? get("device") : "", serial: get("serial"), by: get("by"), replaces: byPortal ? get("replaces") : "" };
}

/** The extensions on busy-lamp keys, read back from the Yealink config lines. */
function keysOf(blob: string): string[] {
  const out: string[] = [];
  for (const m of String(blob ?? "").matchAll(/^linekey\.(\d+)\.value\s*=\s*"?([^"\r\n]*)"?/gm)) out.push(m[2].trim());
  return out.filter(Boolean);
}

function toPhone(x: Record<string, unknown>): DeskPhone {
  const uri = String(x["device-provisioning-sip-uri-1"] ?? "");
  const device = /^sip:([^@]+)@/.exec(uri)?.[1] ?? "";
  const note = readNote(String(x.notes ?? ""));
  const fetched = String(x["device-provisioning-last-retrieved-datetime"] ?? "");
  const signedIn = String(x["device-sip-registration-datetime"] ?? "");
  return {
    mac: String(x["device-provisioning-mac-address"] ?? ""),
    model: String(x["device-models-brand-and-model"] ?? ""),
    device,
    extension: String(x.user ?? "") || device.replace(/\D+$/, ""),
    lastFetched: fetched && !fetched.startsWith("0000") ? fetched : null,
    registered: x["device-sip-registration-state"] === "registered",
    lastOnline: signedIn && !signedIn.startsWith("0000") ? signedIn : null,
    createdAt: String(x["created-datetime"] ?? "") || null,
    byPortal: note.byPortal,
    serial: note.serial,
    by: note.by,
    keys: keysOf(String(x["device-models-overrides-blob"] ?? "")),
    parks: [],
    lines: [1, 2, 3, 4, 5, 6, 7, 8]
      .map((n) => /^sip:([^@]+)@/.exec(String(x[`device-provisioning-sip-uri-${n}`] ?? ""))?.[1] ?? "")
      .filter(Boolean),
    replaces: note.replaces,
    replacedBy: "",
  };
}

type Button = Record<string, unknown>;

/** The phone's button layout from RingLogix's button builder; null if it has none. */
/**
 * A phone's button layout read, retried on 429: RingLogix rate-limits bursts,
 * and a refused read must never pass for "this phone has no buttons" (a
 * replacement would then be made without them). Throws unless it's a clean
 * 200 or 404.
 */
async function readLayout(domain: string, mac: string): Promise<Record<string, unknown> | null> {
  for (let i = 0; ; i++) {
    const { status, data } = await coreApi("GET", `/domains/${enc(domain)}/phoneconfiguration/${enc(mac)}`);
    if (status === 404) return null;
    if (status === 200) {
      const c = data as Record<string, unknown> | null;
      return c && String(c["phoneconfiguration-mac-address"] ?? "").toLowerCase() === mac && Array.isArray(c["phoneconfiguration-buttons"]) ? c : null;
    }
    if ((status === 429 || status >= 500) && i < 4) { await new Promise((r) => setTimeout(r, 800 * (i + 1))); continue; }
    fail("phoneconfiguration", "read", status, data);
  }
}

async function readButtons(domain: string, mac: string): Promise<Button[] | null> {
  const c = await readLayout(domain, mac);
  return c ? (c["phoneconfiguration-buttons"] as Button[]) : null;
}

function withButtons(p: DeskPhone, buttons: Button[] | null): DeskPhone {
  if (!buttons) return p;
  const of = (feature: string) => buttons
    .filter((b) => b["phoneconfiguration-button-feature"] === feature && /^\d+$/.test(String(b["phoneconfiguration-button-target"] ?? "")))
    .map((b) => String(b["phoneconfiguration-button-target"]));
  return { ...p, keys: of("blf"), parks: of("park") };
}

function fail(object: string, action: string, status: number, data: unknown): never {
  const msg = String((data as { message?: string } | null)?.message ?? "").trim();
  throw new RingLogixError(object, action, status, msg);
}

export async function listDeskPhones(domain: string): Promise<DeskPhone[]> {
  const { status, data } = await coreApi("GET", `/domains/${enc(domain)}/phones`);
  if (status === 404) return [];
  if (status !== 200) fail("phone", "list", status, data);
  const phones = (Array.isArray(data) ? data : []).map((x) => toPhone(x as Record<string, unknown>));
  // A few at a time: all at once, RingLogix refuses some with 429.
  const withLayout: DeskPhone[] = [];
  for (let i = 0; i < phones.length; i += 6) {
    withLayout.push(...await Promise.all(phones.slice(i, i + 6).map(async (p) => withButtons(p, await readButtons(domain, p.mac).catch(() => null)))));
  }
  const successor = new Map(withLayout.filter((p) => p.replaces).map((p) => [p.replaces, p.mac]));
  return withLayout
    .map((p) => ({ ...p, replacedBy: successor.get(p.mac) ?? "" }))
    .sort((a, b) => a.extension.localeCompare(b.extension, undefined, { numeric: true }) || a.device.localeCompare(b.device));
}

async function readPhone(domain: string, mac: string): Promise<Record<string, unknown> | null> {
  const { status, data } = await coreApi("GET", `/domains/${enc(domain)}/phones/${enc(mac)}`);
  if (status === 404) return null;
  if (status !== 200) fail("phone", "read", status, data);
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
  return row && String(row["device-provisioning-mac-address"] ?? "").toLowerCase() === mac ? row : null;
}

export interface PhoneModel { model: string; buttons: number }
let models: { at: number; list: PhoneModel[] } | null = null;

/** The Yealink models RingLogix can provision ("SIP-T54W"), with their line-key count. */
export async function yealinkModels(): Promise<PhoneModel[]> {
  if (models && Date.now() - models.at < 3 * 60_000) return models.list;
  const { status, data } = await coreApi("GET", `/phones/models`);
  if (status !== 200) fail("phone", "models", status, data);
  const list = (Array.isArray(data) ? data : [])
    .map((x) => x as Record<string, unknown>)
    .filter((x) => x["device-models-brand"] === "Yealink" && x["device-models-visible-in-portal"] !== "no")
    .map((x) => ({ model: String(x["device-models-model"]), buttons: Number(x["device-models-count-buttons"]) || 0 }))
    .sort((a, b) => a.model.localeCompare(b.model, undefined, { numeric: true }));
  models = { at: Date.now(), list };
  return list;
}

export interface SetupOptions {
  /** Park spots, for park keys. */
  parks: Array<{ spot: string; label: string }>;
  /** The domain's numbers, for caller ID. */
  numbers: Array<{ number: string; label: string }>;
  /** The people on the system (not queues, attendants or numbers), for buttons and "existing extension". */
  people: Array<{ user: string; name: string }>;
  /** The lowest free extension from 100 up. */
  nextExtension: string;
  /** What a new extension copies when the form leaves it out. */
  defaults: { timeZone: string; callerIdNumber: string; callerIdName: string };
}

type Sub = Record<string, unknown> & { user?: string };

/** A real person's extension: three or four digits, not a queue, attendant or number. */
function isPerson(s: Sub): boolean {
  return /^\d{3,4}$/.test(String(s.user ?? "")) && ["Basic User", "Office Manager", "Call Center Supervisor", "Call Center Agent", "Simple User", "Site Manager"].includes(String(s["user-scope"] ?? ""));
}

async function domainUsers(domain: string): Promise<Sub[]> {
  const { status, data } = await coreApi("GET", `/domains/${enc(domain)}/users`);
  if (status !== 200) fail("user", "list", status, data);
  return (Array.isArray(data) ? data : []) as Sub[];
}

export async function setupOptions(domain: string): Promise<SetupOptions> {
  const [users, nums, queues, attendants] = await Promise.all([
    domainUsers(domain),
    coreApi("GET", `/domains/${enc(domain)}/phonenumbers`),
    coreApi("GET", `/domains/${enc(domain)}/callqueues`),
    coreApi("GET", `/domains/${enc(domain)}/autoattendants`),
  ]);
  // Queues and auto attendants are users in RingLogix too (with an email,
  // often); a person is a user that is neither and can sign in.
  const notPeople = new Set([
    ...(Array.isArray(queues.data) ? queues.data : []).map((q) => String((q as { callqueue?: string }).callqueue ?? "")),
    ...(Array.isArray(attendants.data) ? attendants.data : []).map((a) => String((a as { user?: string }).user ?? "")),
  ]);
  const roster = users
    // "No Portal" is a role, not "not a person" (West Coast's staff all have
    // it); the inbound routes 001-006 carry a system- service code instead.
    .filter((u) => /^\d{3,4}$/.test(String(u.user)) && !notPeople.has(String(u.user)) && !String(u["service-code"] ?? "").startsWith("system-")
      && !(u["user-scope"] === "No Portal" && /^paging\b/i.test(String(u["name-first-name"] ?? ""))) && String(u.email ?? "").includes("@"))
    .map((u) => ({ user: String(u.user), name: `${u["name-first-name"] ?? ""} ${u["name-last-name"] ?? ""}`.replace(/\s+\.?$/, "").replace(/\s+/g, " ").trim() }))
    .sort((a, b) => a.user.localeCompare(b.user, undefined, { numeric: true }));
  const taken = new Set(users.map((u) => String(u.user)));
  let next = 100;
  while (taken.has(String(next)) && next < 9999) next++;
  const people = users.filter(isPerson);
  const template = people[0] ?? {};
  const numbers = (ok(nums.status) && Array.isArray(nums.data) ? nums.data : [])
    .map((x) => x as Record<string, unknown>)
    .filter((x) => x.enabled !== "no" && String(x["dial-rule-application"] ?? "").startsWith("to-user"))
    .map((x) => ({ number: String(x.phonenumber), label: String(x["dial-rule-description"] ?? "").trim() }));
  const parks = (Array.isArray(queues.data) ? queues.data : [])
    .map((q) => q as { callqueue?: string; description?: string })
    .filter((q) => /^park/i.test(q.description ?? "") || /^7[1-4]\d$/.test(q.callqueue ?? ""))
    .map((q) => ({ spot: String(q.callqueue), label: String(q.description ?? "").trim() || `Park ${q.callqueue}` }))
    .sort((a, b) => a.spot.localeCompare(b.spot, undefined, { numeric: true }));
  return {
    parks,
    people: roster,
    numbers,
    nextExtension: String(next),
    defaults: {
      timeZone: String(template["time-zone"] ?? "US/Pacific"),
      callerIdNumber: String(template["caller-id-number"] ?? numbers[0]?.number ?? ""),
      callerIdName: String(template["caller-id-name"] ?? ""),
    },
  };
}

/** The bare extension if it's free (a new person's phone), else "<ext><letter>". m, t, w, p are RingLogix's apps'. */
async function freeDevice(domain: string, extension: string): Promise<string> {
  const { status, data } = await coreApi("GET", `/domains/${enc(domain)}/users/${enc(extension)}/devices`);
  if (status !== 200 && status !== 404) fail("device", "list", status, data);
  const taken = new Set((Array.isArray(data) ? data : []).map((d) => String((d as { device?: string }).device ?? "").toLowerCase()));
  if (!taken.has(extension)) return extension;
  for (const letter of "abcdefghijklnoqrsuvxyz") {
    const name = `${extension}${letter}`;
    if (!taken.has(name)) return name;
  }
  throw new ProvisioningError(`Extension ${extension} has no free device names left.`);
}

export interface NewPerson {
  firstName: string;
  lastName: string;
  email: string;
  role: "Basic User" | "Office Manager";
  department?: string;
  timeZone?: string;
  callerIdNumber?: string;
  callerIdName?: string;
  voicemail: boolean;
  voicemailPin?: string;
  voicemailToEmail: boolean;
}

export interface SetupInput {
  extension: string;
  /** Present: create the extension first. Absent: it already exists. */
  person?: NewPerson;
  /** Present: register this phone on the extension. */
  phone?: { mac: string; model: string; serial?: string; keys?: string[]; parks?: string[] };
  by: string;
}

export interface SetupResult {
  extension: string;
  created: boolean;
  phone: DeskPhone | null;
  /** What was done, in order, for the confirmation. */
  steps: string[];
}

const clean = (s: unknown, max = 60) => String(s ?? "").replace(/[\r\n"]/g, " ").trim().slice(0, max);

export async function setupExtension(domain: string, input: SetupInput): Promise<SetupResult> {
  const extension = clean(input.extension, 6);
  if (!/^\d{3,4}$/.test(extension)) throw new ProvisioningError("An extension is 3 or 4 digits.");
  if (!input.person && !input.phone) throw new ProvisioningError("Nothing to set up.");

  const users = await domainUsers(domain);
  const exists = users.some((u) => String(u.user) === extension);
  const person = input.person;
  if (person && exists) throw new ProvisioningError(`Extension ${extension} is already taken. Pick another number.`, 409);
  if (!person && !exists) throw new ProvisioningError(`There's no extension ${extension} on this phone system.`);

  // Check everything before writing anything.
  let mac: string | null = null;
  let model: PhoneModel | undefined;
  let keys: string[] = [];
  let parks: Array<{ spot: string; label: string }> = [];
  const options = await setupOptions(domain);
  if (input.phone) {
    mac = normalizeMac(input.phone.mac);
    if (!mac) throw new ProvisioningError("A MAC address is 12 characters, 0-9 and A-F (it's on the sticker on the phone and the box).");
    model = (await yealinkModels()).find((m) => m.model === clean(input.phone?.model));
    if (!model) throw new ProvisioningError("Pick the phone's model from the list.");
    if (await readPhone(domain, mac)) throw new ProvisioningError("That MAC address is already set up. Remove it first to set it up again.", 409);
    const known = new Set(users.map((u) => String(u.user)));
    keys = [...new Set((input.phone.keys ?? []).map((k) => clean(k, 6)))].filter((k) => k !== extension && known.has(k));
    const wanted = new Set((input.phone.parks ?? []).map((k) => clean(k, 6)));
    parks = options.parks.filter((p) => wanted.has(p.spot));
    // RingLogix often reports 0 buttons; Yealink desk phones page up to 27 or more keys.
    const room = model.buttons > 1 ? model.buttons - 1 : 27;
    if (keys.length + parks.length > room) throw new ProvisioningError(`A Yealink ${model.model} has room for ${room} buttons besides its line; ${keys.length + parks.length} were picked.`);
  }
  if (person) {
    if (!clean(person.firstName) || !clean(person.lastName)) throw new ProvisioningError("First and last name are both needed.");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(person.email, 120))) throw new ProvisioningError("That email address doesn't look right.");
    if (person.voicemail && person.voicemailPin && !/^\d{4,10}$/.test(person.voicemailPin)) throw new ProvisioningError("A voicemail PIN is 4 to 10 digits.");
    if (!["Basic User", "Office Manager"].includes(person.role)) throw new ProvisioningError("Pick a role.");
  }

  const steps: string[] = [];
  const undo: Array<() => Promise<unknown>> = [];
  try {
    if (person) {
      const opts = options;
      const template = users.find(isPerson) ?? {};
      const cid = (clean(person.callerIdNumber, 15) || opts.defaults.callerIdNumber).replace(/\D/g, "");
      const body: Record<string, unknown> = {
        synchronous: "yes",
        user: extension,
        "name-first-name": clean(person.firstName),
        "name-last-name": clean(person.lastName),
        email: clean(person.email, 120),
        "user-scope": person.role,
        "time-zone": clean(person.timeZone, 40) || opts.defaults.timeZone,
        "caller-id-number": cid,
        "caller-id-name": clean(person.callerIdName, 30) || opts.defaults.callerIdName,
        "caller-id-number-emergency": cid.replace(/^1(?=\d{10}$)/, ""),
        "dial-plan": String(template["dial-plan"] ?? domain),
        "dial-policy": String(template["dial-policy"] ?? "US and Canada"),
        "directory-name-visible-in-list-enabled": "yes",
        "voicemail-enabled": person.voicemail ? "yes" : "no",
        "email-send-alert-new-voicemail-enabled": person.voicemail && person.voicemailToEmail ? "yes" : "no",
        "email-send-alert-new-voicemail-behavior": person.voicemail && person.voicemailToEmail ? "attnew" : "no",
      };
      if (/^\d{3}$/.test(cid.replace(/^1/, "").slice(0, 3))) body["area-code"] = Number(cid.replace(/^1/, "").slice(0, 3));
      if (person.department) body.department = clean(person.department, 40);
      if (person.voicemail && person.voicemailPin) body["voicemail-login-pin"] = person.voicemailPin;
      const res = await coreApi("POST", `/domains/${enc(domain)}/users`, body);
      if (!ok(res.status)) fail("user", "create", res.status, res.data);
      undo.push(() => coreApi("DELETE", `/domains/${enc(domain)}/users/${enc(extension)}`));
      steps.push(`Created extension ${extension} for ${clean(person.firstName)} ${clean(person.lastName)}`);
      steps.push(person.voicemail ? `Voicemail on${person.voicemailToEmail ? ", sent to their email" : ""}` : "Voicemail off");
    }

    let phone: DeskPhone | null = null;
    if (input.phone && mac && model) {
      const device = await freeDevice(domain, extension);
      const created = await createDevice(domain, extension, device);
      undo.push(() => coreApi("DELETE", `/domains/${enc(domain)}/users/${enc(extension)}/devices/${enc(device)}`));
      steps.push(`Added line ${device}`);

      const body = {
        "device-provisioning-mac-address": mac,
        domain,
        "device-models-brand-and-model": `Yealink ${model.model}`,
        "device-provisioning-registration-core-server": (created as unknown as { "core-server"?: string })["core-server"] || "Core1-sjc",
        notes: noteOf(device, clean(input.phone.serial, 40).replace(/[^\w-]/g, ""), input.by),
        "device-provisioning-sip-uri-1": `sip:${device}@${domain}`,
        "device-provisioning-line-1-enabled": "yes",
        "device-provisioning-sip-uri-1-shared-line-enabled": "private",
        "device-provisioning-sip-uri-2": "n/a",
        "device-provisioning-line-2-enabled": "no",
        "device-provisioning-sip-uri-2-shared-line-enabled": "private",
        "device-provisioning-sip-transport-protocol": "udp",
        "device-provisioning-directory": "disabled",
      };
      const res = await coreApi("POST", `/domains/${enc(domain)}/phones`, body);
      if (!ok(res.status)) fail("phone", "create", res.status, res.data);
      undo.push(() => coreApi("DELETE", `/domains/${enc(domain)}/phones/${enc(mac)}`));
      const row = await readPhone(domain, mac);
      if (!row) throw new ProvisioningError("The phone system accepted the phone but doesn't list it. Nothing was kept; try again.", 502);
      steps.push(`Registered the Yealink ${model.model} (${mac.toUpperCase().match(/.{2}/g)?.join(":")})`);

      // The button layout, as RingLogix's button builder stores it: the line,
      // then park keys, then colleagues, like our existing phones.
      const fullName = (u: string) => {
        const r = users.find((x) => String(x.user) === u);
        return clean(`${r?.["name-first-name"] ?? ""} ${r?.["name-last-name"] ?? ""}`.replace(/\s+\.?$/, ""), 30) || u;
      };
      const ownName = person ? clean(`${person.firstName} ${person.lastName}`, 30) : fullName(extension);
      const button = (order: number, feature: string, target: string, label: string, extra: Record<string, unknown> = {}) => ({
        "phoneconfiguration-button-order": order,
        "phoneconfiguration-button-type": "linekey",
        "phoneconfiguration-button-feature": feature,
        "phoneconfiguration-button-target": Number(target),
        "phoneconfiguration-button-label": label,
        "phoneconfiguration-button-locked": null,
        "phoneconfiguration-extra": extra,
      });
      const buttons = [
        button(1, "line", extension, ownName),
        ...parks.map((p, i) => button(2 + i, "park", p.spot, p.label)),
        ...keys.map((k, i) => button(2 + parks.length + i, "blf", k, fullName(k), { dynamic: false })),
      ];
      const conf = await coreApi("POST", `/domains/${enc(domain)}/phoneconfiguration`, {
        "phoneconfiguration-mac-address": mac,
        "phoneconfiguration-description": "",
        "phoneconfiguration-brand": "Yealink",
        "phoneconfiguration-model": model.model,
        "phoneconfiguration-domain": domain,
        "phoneconfiguration-buttons": buttons,
      });
      if (!ok(conf.status)) fail("phoneconfiguration", "create", conf.status, conf.data);
      undo.push(() => coreApi("DELETE", `/domains/${enc(domain)}/phoneconfiguration/${enc(mac)}`));
      phone = withButtons(toPhone(row), await readButtons(domain, mac));
      if (parks.length) steps.push(`Park keys for ${parks.map((p) => p.spot).join(", ")}`);
      if (keys.length) steps.push(`Buttons for ${keys.join(", ")}`);
    }
    return { extension, created: Boolean(person), phone, steps };
  } catch (err) {
    for (const u of undo.reverse()) await u().catch(() => null);
    throw err;
  }
}

/**
 * Everything needed to put a phone back exactly as it was: its MAC entry,
 * its button layout, and (for a phone removed with its device) which device
 * to recreate. Taken before a remove or retire, kept in the change log.
 */
export interface PhoneSnapshot {
  mac: string;
  extension: string;
  device: string;
  /** The device went too, so undoing recreates it. */
  deviceDeleted: boolean;
  row: Record<string, unknown>;
  layout: Record<string, unknown> | null;
}

async function snapshotOf(domain: string, mac: string, row: Record<string, unknown>, deviceDeleted: boolean): Promise<PhoneSnapshot> {
  const layout = await readLayout(domain, mac);
  const phone = toPhone(row);
  return {
    mac,
    extension: phone.extension,
    device: deviceDeleted ? readNote(String(row.notes ?? "")).device : phone.device,
    deviceDeleted,
    row: Object.fromEntries(Object.entries(row).filter(([k]) => !/password/i.test(k))),
    layout: layout && String(layout["phoneconfiguration-mac-address"] ?? "").toLowerCase() === mac && Array.isArray(layout["phoneconfiguration-buttons"]) ? layout : null,
  };
}

/** Puts a removed or retired phone back from its snapshot. */
export async function restorePhone(domain: string, snap: PhoneSnapshot): Promise<DeskPhone> {
  const mac = normalizeMac(snap.mac);
  if (!mac) throw new ProvisioningError("That isn't a MAC address.");
  if (await readPhone(domain, mac)) throw new ProvisioningError("That MAC address is set up again already.", 409);
  if (snap.deviceDeleted && snap.device && snap.extension) {
    const exists = await coreApi("GET", `/domains/${enc(domain)}/users/${enc(snap.extension)}/devices/${enc(snap.device)}`);
    if (exists.status !== 200) await createDevice(domain, snap.extension, snap.device);
  }
  const body: Record<string, unknown> = { domain };
  for (const [k, v] of Object.entries(snap.row)) if (copyable(k) && v !== null && v !== undefined) body[k] = v;
  body["device-provisioning-mac-address"] = mac;
  body.notes = snap.row.notes ?? "";
  const res = await coreApi("POST", `/domains/${enc(domain)}/phones`, body);
  if (!ok(res.status)) fail("phone", "create", res.status, res.data);
  if (snap.layout) {
    const copy: Record<string, unknown> = {
      "phoneconfiguration-mac-address": mac,
      "phoneconfiguration-description": snap.layout["phoneconfiguration-description"] ?? "",
      "phoneconfiguration-brand": snap.layout["phoneconfiguration-brand"] || "Yealink",
      "phoneconfiguration-model": snap.layout["phoneconfiguration-model"] || String(snap.row["device-models-brand-and-model"] ?? "").replace(/^Yealink\s+/, ""),
      "phoneconfiguration-domain": domain,
      "phoneconfiguration-buttons": snap.layout["phoneconfiguration-buttons"],
    };
    for (const k of ["phoneconfiguration-directory", "phoneconfiguration-extra", "phoneconfiguration-sidecars"]) {
      const v = snap.layout[k];
      if (v && v !== "" && !(Array.isArray(v) && !v.length)) copy[k] = v;
    }
    await coreApi("POST", `/domains/${enc(domain)}/phoneconfiguration`, copy);
  }
  const row = await readPhone(domain, mac);
  if (!row) throw new ProvisioningError("The phone system accepted the phone but doesn't list it.", 502);
  return withButtons(toPhone(row), await readButtons(domain, mac));
}

/** Removes a portal-made phone and its device. Phones set up elsewhere are refused. Returns what it removed. */
export async function removeDeskPhone(domain: string, macInput: string): Promise<PhoneSnapshot> {
  const mac = normalizeMac(macInput);
  if (!mac) throw new ProvisioningError("That isn't a MAC address.");
  const row = await readPhone(domain, mac);
  if (!row) throw new ProvisioningError("That phone isn't set up.", 404);
  const phone = toPhone(row);
  if (!phone.byPortal) throw new ProvisioningError("This phone was set up in the phone system, not here; change it there.", 403);
  const snap = await snapshotOf(domain, mac, row, Boolean(readNote(String(row.notes ?? "")).device));
  const res = await coreApi("DELETE", `/domains/${enc(domain)}/phones/${enc(mac)}`);
  if (!ok(res.status)) fail("phone", "delete", res.status, res.data);
  await coreApi("DELETE", `/domains/${enc(domain)}/phoneconfiguration/${enc(mac)}`).catch(() => null);
  const { device } = readNote(String(row.notes ?? ""));
  if (device && phone.extension) {
    await coreApi("DELETE", `/domains/${enc(domain)}/users/${enc(phone.extension)}/devices/${enc(device)}`).catch(() => null);
  }
  return snap;
}

// What a phone entry carries that isn't the phone's own state: copied as-is
// onto the replacement. Everything else (the MAC, when it last fetched, its
// registration, the read-only line lists) belongs to the old phone.
function copyable(key: string): boolean {
  if (key === "device-provisioning-mac-address" || key === "device-provisioning-last-retrieved-datetime") return false;
  if (/^device-provisioning-line-\d+-extensions$/.test(key)) return false;
  return key.startsWith("device-provisioning-") || key === "device-models-brand-and-model" || key === "device-models-overrides-blob";
}

export interface ReplaceInput {
  /** The phone being replaced. */
  oldMac: string;
  /** The new phone. */
  mac: string;
  /** The new phone's model, if it isn't the same as the old one ("SIP-T54W"). */
  model?: string;
  serial?: string;
  by: string;
  /**
   * The new phone is already set up on this system (on another extension):
   * take it off there first. Its old entry and layout go; the extension it
   * was on keeps its device and everything else.
   */
  takeOver?: boolean;
}

/**
 * Sets a new phone up exactly like an existing one: the same lines (so the
 * same extensions and devices), settings and button layout, on a new MAC.
 * Nothing about the extensions changes, and the old phone keeps working
 * until it's unplugged or retired.
 */
export async function replaceDeskPhone(domain: string, input: ReplaceInput): Promise<SetupResult & { movedFrom?: PhoneSnapshot }> {
  const oldMac = normalizeMac(input.oldMac);
  const mac = normalizeMac(input.mac);
  if (!oldMac) throw new ProvisioningError("Pick the phone being replaced.");
  if (!mac) throw new ProvisioningError("A MAC address is 12 characters, 0-9 and A-F (it's on the sticker on the phone and the box).");
  if (mac === oldMac) throw new ProvisioningError("That's the old phone's MAC. Enter the new phone's.");
  const old = await readPhone(domain, oldMac);
  if (!old) throw new ProvisioningError("The phone being replaced isn't set up on this phone system any more.", 404);
  const existing = await readPhone(domain, mac);
  if (existing && !input.takeOver) {
    const on = toPhone(existing).extension;
    throw new ProvisioningError(`That phone is set up${on ? ` on extension ${on}` : ""} already. Tick "Move it here" to take it off there and use it for this one.`, 409);
  }

  let brandModel = String(old["device-models-brand-and-model"] ?? "");
  const wanted = clean(input.model);
  if (wanted && `Yealink ${wanted}` !== brandModel) {
    if (!(await yealinkModels()).some((m) => m.model === wanted)) throw new ProvisioningError("Pick the new phone's model from the list.");
    brandModel = `Yealink ${wanted}`;
  }
  const oldPhone = toPhone(old);
  const serial = clean(input.serial, 40).replace(/[^\w-]/g, "");

  const body: Record<string, unknown> = { domain };
  for (const [k, v] of Object.entries(old)) if (copyable(k) && v !== null && v !== undefined) body[k] = v;
  body["device-provisioning-mac-address"] = mac;
  body["device-models-brand-and-model"] = brandModel;
  body.notes = [NOTE, `replaces ${oldMac}`, serial && `serial ${serial}`, input.by && `by ${input.by}`].filter(Boolean).join(" · ");

  // The old phone's button layout, if it has one.
  const layout = await readLayout(domain, oldMac);
  const hasLayout = Boolean(layout);

  const steps: string[] = [];
  const undo: Array<() => Promise<unknown>> = [];
  let movedFrom: PhoneSnapshot | undefined;
  try {
    if (existing) {
      // Take the phone off the extension it's on now; put back if anything fails.
      const snap = await snapshotOf(domain, mac, existing, false);
      await coreApi("DELETE", `/domains/${enc(domain)}/phoneconfiguration/${enc(mac)}`);
      const gone = await coreApi("DELETE", `/domains/${enc(domain)}/phones/${enc(mac)}`);
      if (!ok(gone.status)) fail("phone", "delete", gone.status, gone.data);
      undo.push(() => restorePhone(domain, snap));
      movedFrom = snap;
      steps.push(`Took the phone off extension ${snap.extension || "?"} (that extension stays as it is)`);
    }
    const res = await coreApi("POST", `/domains/${enc(domain)}/phones`, body);
    if (!ok(res.status)) fail("phone", "create", res.status, res.data);
    undo.push(() => coreApi("DELETE", `/domains/${enc(domain)}/phones/${enc(mac)}`));
    const row = await readPhone(domain, mac);
    if (!row) throw new ProvisioningError("The phone system accepted the phone but doesn't list it. Nothing was kept; try again.", 502);
    steps.push(`Registered the ${brandModel} (${mac.toUpperCase().match(/.{2}/g)?.join(":")})`);
    steps.push(`Same ${oldPhone.lines.length === 1 ? "line" : "lines"} as the old phone: ${oldPhone.lines.join(", ")}`);

    if (hasLayout && layout) {
      const copy: Record<string, unknown> = {
        "phoneconfiguration-mac-address": mac,
        "phoneconfiguration-description": layout["phoneconfiguration-description"] ?? "",
        "phoneconfiguration-brand": "Yealink",
        "phoneconfiguration-model": brandModel.replace(/^Yealink\s+/, ""),
        "phoneconfiguration-domain": domain,
        "phoneconfiguration-buttons": layout["phoneconfiguration-buttons"],
      };
      for (const k of ["phoneconfiguration-directory", "phoneconfiguration-extra", "phoneconfiguration-sidecars"]) {
        const v = layout[k];
        if (v && !(Array.isArray(v) && v.length === 0) && v !== "") copy[k] = v;
      }
      const made = await coreApi("POST", `/domains/${enc(domain)}/phoneconfiguration`, copy);
      if (!ok(made.status)) fail("phoneconfiguration", "create", made.status, made.data);
      undo.push(() => coreApi("DELETE", `/domains/${enc(domain)}/phoneconfiguration/${enc(mac)}`));
      steps.push("Same buttons as the old phone");
    }
    const phone = withButtons(toPhone(row), await readButtons(domain, mac));
    steps.push("The old phone stays set up until you retire it");
    return { extension: oldPhone.extension, created: false, phone, steps, movedFrom };
  } catch (err) {
    for (const u of undo.reverse()) await u().catch(() => null);
    throw err;
  }
}

/**
 * Stops RingLogix configuring a phone that has been replaced: its MAC entry
 * and button layout go; the lines and devices it shared with its
 * replacement stay. Only phones something else replaced can be retired.
 */
export async function retireDeskPhone(domain: string, macInput: string): Promise<PhoneSnapshot> {
  const mac = normalizeMac(macInput);
  if (!mac) throw new ProvisioningError("That isn't a MAC address.");
  const phones = await listDeskPhones(domain);
  const phone = phones.find((p) => p.mac === mac);
  if (!phone) throw new ProvisioningError("That phone isn't set up.", 404);
  if (!phone.replacedBy) throw new ProvisioningError("Only a phone that has been replaced can be retired.", 403);
  const row = await readPhone(domain, mac);
  const snap = await snapshotOf(domain, mac, row ?? {}, false);
  const res = await coreApi("DELETE", `/domains/${enc(domain)}/phones/${enc(mac)}`);
  if (!ok(res.status)) fail("phone", "delete", res.status, res.data);
  await coreApi("DELETE", `/domains/${enc(domain)}/phoneconfiguration/${enc(mac)}`).catch(() => null);
  return snap;
}
