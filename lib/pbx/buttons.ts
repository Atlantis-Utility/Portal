import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, pbxWrite, readOne } from "./write";

/**
 * A desk phone's buttons, through RingLogix's button builder (v2
 * /phoneconfiguration/{mac}), for any phone: ones set up here and ones set
 * up in RingLogix.
 *
 * PUT /phoneconfiguration/{mac} (brand, model, domain, description) answers
 * 202 and REPLACES the whole `phoneconfiguration-buttons` list; a phone with
 * no layout gets one with POST. Verified 2026-12-04 on a throwaway phone,
 * every kind read back exactly as written:
 *   line / shared_line / blf / park   target = the extension or spot
 *   speed_dial                        target = the number
 *   dtmf                              target = the digits sent ("*97")
 *   queue_status                      target "" (logs in/out of ALL queues;
 *                                     a queue given here is dropped)
 *   timeframe_status                  target = timeframe name, extra
 *                                     {timeframe, targetUser} (whose
 *                                     routing; "" = the company's)
 *   "" (blank)                        an unassigned key, kept in place
 * `phoneconfiguration-button-locked: 1` is RingLogix's padlock (the user
 * can't change that key on the phone). A BLF with target "All" and extra
 * {dynamic: true} fills the remaining keys with every colleague.
 * Sidecar keys (type "expansion_module") are left exactly as they are.
 */

export const FEATURES = ["line", "shared_line", "blf", "park", "speed_dial", "dtmf", "queue_status", "timeframe_status"] as const;
export type Feature = (typeof FEATURES)[number] | "";

export interface Button {
  /** Key number, 1 up. */
  order: number;
  /** "" for an unassigned key. */
  feature: string;
  target: string;
  label: string;
  /** RingLogix's padlock: can't be changed from the phone. */
  locked: boolean;
  /** A BLF "All": every colleague, filled in by RingLogix. */
  dynamic: boolean;
  /** Timeframe toggle: whose routing it switches ("" = the company's). */
  timeframeUser: string;
  /** Not editable here (sidecar keys, kinds this editor doesn't know): saved back untouched. */
  kept: boolean;
}

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const isFeature = (f: string): f is Feature => f === "" || (FEATURES as readonly string[]).includes(f);

function raw(domain: string, mac: string) {
  return readOne("phoneconfiguration", `/domains/${enc(domain)}/phoneconfiguration/${enc(mac)}`);
}

function hasLayout(x: Raw | null, mac: string): x is Raw {
  return Boolean(x && s(x["phoneconfiguration-mac-address"]).toLowerCase() === mac && Array.isArray(x["phoneconfiguration-buttons"]));
}

function toButton(b: Raw): Button {
  const feature = s(b["phoneconfiguration-button-feature"]);
  const extra = (b["phoneconfiguration-extra"] ?? {}) as Raw;
  const type = s(b["phoneconfiguration-button-type"]) || "linekey";
  return {
    order: Number(b["phoneconfiguration-button-order"]) || 0,
    feature,
    target: s(b["phoneconfiguration-button-target"]),
    label: s(b["phoneconfiguration-button-label"]),
    locked: Number(b["phoneconfiguration-button-locked"]) === 1,
    dynamic: extra.dynamic === true,
    timeframeUser: s(extra.targetUser),
    kept: type !== "linekey" || !isFeature(feature),
  };
}

export async function getButtons(domain: string, mac: string): Promise<{ exists: boolean; buttons: Button[] }> {
  const m = s(mac).toLowerCase();
  const x = await raw(domain, m);
  if (!hasLayout(x, m)) return { exists: false, buttons: [] };
  return {
    exists: true,
    buttons: (x["phoneconfiguration-buttons"] as Raw[]).map(toButton).filter((b) => b.order > 0).sort((a, b) => a.order - b.order),
  };
}

export interface ButtonInput {
  feature: Feature;
  target: string;
  label: string;
  locked?: boolean;
  dynamic?: boolean;
  timeframeUser?: string;
}

function validate(b: ButtonInput, i: number): Required<ButtonInput> {
  const where = `Key ${i + 1}`;
  const feature = s(b.feature) as Feature;
  if (!isFeature(feature)) throw new PbxError(`${where}: pick what the button does.`);
  const target = s(b.target).trim();
  const label = s(b.label).replace(/[\r\n"]/g, " ").trim().slice(0, 30);
  const out = { feature, target, label, locked: Boolean(b.locked), dynamic: false, timeframeUser: "" };
  switch (feature) {
    case "":
      return { ...out, target: "", label: "" };
    case "speed_dial":
      if (!/^\+?[\d*#]{2,15}$/.test(target)) throw new PbxError(`${where}: a speed dial needs a number.`);
      return { ...out, label: label || target };
    case "dtmf":
      if (!/^[\d*#,]{1,32}$/.test(target)) throw new PbxError(`${where}: DTMF sends digits (0-9, * and #).`);
      return { ...out, label: label || target };
    case "queue_status":
      return { ...out, target: "", label: label || "Queues" };
    case "timeframe_status":
      if (!target) throw new PbxError(`${where}: pick the timeframe it switches.`);
      return { ...out, label: label || target, timeframeUser: s(b.timeframeUser).trim() };
    case "blf":
      if (b.dynamic || target.toLowerCase() === "all") return { ...out, target: "All", dynamic: true, label: "" };
      if (!/^\d{2,11}$/.test(target)) throw new PbxError(`${where}: pick an extension.`);
      return { ...out, label: label || target };
    default:
      if (!/^\d{2,11}$/.test(target)) throw new PbxError(`${where}: pick ${feature === "park" ? "a park spot" : "an extension"}.`);
      return { ...out, label: label || target };
  }
}

function toRaw(order: number, b: Required<ButtonInput>): Raw {
  const numeric = /^\d+$/.test(b.target) && ["line", "shared_line", "blf", "park"].includes(b.feature);
  return {
    "phoneconfiguration-button-order": order,
    "phoneconfiguration-button-type": "linekey",
    "phoneconfiguration-button-feature": b.feature,
    "phoneconfiguration-button-target": numeric ? Number(b.target) : b.target,
    "phoneconfiguration-button-label": b.label,
    "phoneconfiguration-button-locked": b.locked ? 1 : null,
    "phoneconfiguration-extra": b.feature === "blf" ? { dynamic: b.dynamic }
      : b.feature === "timeframe_status" ? { timeframe: b.target, targetUser: b.timeframeUser }
      : {},
  };
}

/** One key's identity, for checking a save took and an undo is still safe. */
export const keySig = (b: { order: number; feature: string; target: string; locked: boolean }) =>
  `${b.order}:${b.feature}:${b.feature === "queue_status" ? "" : b.target}:${b.locked ? 1 : 0}`;

/**
 * Saves a phone's line keys in order, key 1 first, blanks included so every
 * key stays where it is. Sidecar keys and kinds this editor doesn't know are
 * written back untouched at their own numbers.
 */
export async function saveButtons(ctx: SystemCtx, macInput: string, model: string, input: ButtonInput[]): Promise<Button[]> {
  const mac = s(macInput).toLowerCase().replace(/[^0-9a-f]/g, "");
  if (mac.length !== 12) throw new PbxError("That isn't a MAC address.");
  if (input.length > 60) throw new PbxError("That's more keys than a phone has.");
  // Trailing blank keys carry nothing; RingLogix shows missing keys as blank.
  let n = input.length;
  while (n > 0 && !s(input[n - 1]?.feature)) n--;
  const wanted = input.slice(0, n).map(validate);
  if (!wanted.length || wanted[0].feature !== "line") throw new PbxError("Key 1 has to be a line.");

  const current = await raw(ctx.domain, mac);
  const exists = hasLayout(current, mac);
  const keep = exists ? (current["phoneconfiguration-buttons"] as Raw[]).filter((b) => toButton(b).kept && toButton(b).order > 0) : [];
  const firstKept = keep.length ? Math.min(...keep.map((k) => Number(k["phoneconfiguration-button-order"]))) : Infinity;
  if (wanted.length >= firstKept) throw new PbxError(`This phone's sidecar starts at key ${firstKept}, so its line keys stop at ${firstKept - 1}.`);

  const buttons: Raw[] = [...wanted.map((b, i) => toRaw(i + 1, b)), ...keep];

  const brandModel = s(model).replace(/^Yealink\s+/i, "");
  const payload: Raw = {
    "phoneconfiguration-description": exists ? s(current["phoneconfiguration-description"]) : "",
    "phoneconfiguration-brand": exists ? s(current["phoneconfiguration-brand"]) || "Yealink" : "Yealink",
    "phoneconfiguration-model": exists ? s(current["phoneconfiguration-model"]) || brandModel : brandModel,
    "phoneconfiguration-domain": ctx.domain,
    "phoneconfiguration-buttons": buttons,
  };
  if (exists) {
    for (const k of ["phoneconfiguration-directory", "phoneconfiguration-extra", "phoneconfiguration-sidecars"]) {
      const v = current[k];
      if (v && v !== "" && !(Array.isArray(v) && !v.length)) payload[k] = v;
    }
  } else {
    payload["phoneconfiguration-mac-address"] = mac;
  }
  // What should read back: every line key we sent, blanks included.
  const want = wanted.map((b, i) => keySig({ order: i + 1, ...b })).filter((x) => !/^\d+::/.test(x)).join(",");
  const sig = (bs: Button[]) => bs.filter((b) => !b.kept && b.feature).map(keySig).join(",");
  return pbxWrite(ctx, {
    resource: "buttons",
    key: mac,
    action: exists ? "update" : "create",
    summary: `Changed the buttons on the phone ${mac.toUpperCase().match(/.{2}/g)?.join(":")}`,
    read: async () => (await getButtons(ctx.domain, mac)).buttons,
    write: () => exists
      ? core("PUT", `/domains/${enc(ctx.domain)}/phoneconfiguration/${enc(mac)}`, payload)
      : core("POST", `/domains/${enc(ctx.domain)}/phoneconfiguration`, payload),
    check: (bs) => sig(bs) === want,
  });
}

/** Line keys as saved, for putting a layout back (undo); old log entries used `locked` for "kept". */
export function inputsOf(bs: Array<Partial<Button>>): ButtonInput[] {
  const lineKeys = bs.filter((b) => !(b.kept ?? (b.locked && b.dynamic === undefined)));
  const max = Math.max(0, ...lineKeys.map((b) => Number(b.order) || 0));
  const out: ButtonInput[] = Array.from({ length: max }, () => ({ feature: "", target: "", label: "" }));
  for (const b of lineKeys) {
    const o = Number(b.order) || 0;
    if (o < 1) continue;
    out[o - 1] = {
      feature: (b.feature ?? "") as Feature,
      target: s(b.target),
      label: s(b.label),
      locked: b.kept === undefined ? false : Boolean(b.locked),
      dynamic: Boolean(b.dynamic),
      timeframeUser: s(b.timeframeUser),
    };
  }
  return out;
}
