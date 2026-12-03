import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, pbxWrite, readOne } from "./write";

/**
 * A desk phone's buttons, through RingLogix's button builder (v2
 * /phoneconfiguration/{mac}), for any phone: ones set up here and ones set
 * up in RingLogix.
 *
 * Verified 2026-12-03 on a test phone: PUT /phoneconfiguration/{mac} with
 * the brand, model, domain and description answers 202 and REPLACES the
 * whole `phoneconfiguration-buttons` list. A phone with no layout yet gets
 * one with POST. Buttons this editor doesn't understand (dynamic "all
 * colleagues" keys, queue or schedule status) are kept as they are, at
 * their own key numbers.
 */

export type Feature = "line" | "blf" | "park" | "speed_dial";
export interface Button {
  /** Key number, 1 up. */
  order: number;
  feature: string;
  target: string;
  label: string;
  /** Kept untouched (dynamic or unknown kinds). */
  locked: boolean;
}

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const EDITABLE: Feature[] = ["line", "blf", "park", "speed_dial"];

function raw(domain: string, mac: string) {
  return readOne("phoneconfiguration", `/domains/${enc(domain)}/phoneconfiguration/${enc(mac)}`);
}

function hasLayout(x: Raw | null, mac: string): x is Raw {
  return Boolean(x && s(x["phoneconfiguration-mac-address"]).toLowerCase() === mac && Array.isArray(x["phoneconfiguration-buttons"]));
}

function toButton(b: Raw): Button {
  const feature = s(b["phoneconfiguration-button-feature"]);
  const extra = (b["phoneconfiguration-extra"] ?? {}) as Raw;
  return {
    order: Number(b["phoneconfiguration-button-order"]) || 0,
    feature,
    target: s(b["phoneconfiguration-button-target"]),
    label: s(b["phoneconfiguration-button-label"]),
    locked: !EDITABLE.includes(feature as Feature) || extra.dynamic === true,
  };
}

export async function getButtons(domain: string, mac: string): Promise<{ exists: boolean; buttons: Button[] }> {
  const m = s(mac).toLowerCase();
  const x = await raw(domain, m);
  if (!hasLayout(x, m)) return { exists: false, buttons: [] };
  return {
    exists: true,
    buttons: (x["phoneconfiguration-buttons"] as Raw[]).map(toButton).filter((b) => b.feature).sort((a, b) => a.order - b.order),
  };
}

export interface ButtonInput { feature: Feature; target: string; label: string }

function validate(b: ButtonInput, i: number): ButtonInput {
  const where = `Key ${i + 1}`;
  if (!EDITABLE.includes(b.feature)) throw new PbxError(`${where}: pick what the button does.`);
  const target = s(b.target).trim();
  const label = s(b.label).replace(/[\r\n"]/g, " ").trim().slice(0, 30);
  if (b.feature === "speed_dial") {
    if (!/^\+?[\d*#]{2,15}$/.test(target)) throw new PbxError(`${where}: a speed dial needs a number.`);
  } else if (!/^\d{2,6}$/.test(target)) {
    throw new PbxError(`${where}: pick ${b.feature === "park" ? "a park spot" : "an extension"}.`);
  }
  return { feature: b.feature, target, label: label || target };
}

/**
 * Saves a phone's buttons in order (key 1 first). Untouched kinds already
 * on the phone stay at their own key numbers, after these if they'd clash.
 */
export async function saveButtons(ctx: SystemCtx, macInput: string, model: string, input: ButtonInput[]): Promise<Button[]> {
  const mac = s(macInput).toLowerCase().replace(/[^0-9a-f]/g, "");
  if (mac.length !== 12) throw new PbxError("That isn't a MAC address.");
  if (!input.length || input[0].feature !== "line") throw new PbxError("Key 1 has to be the phone's own line.");
  if (input.length > 60) throw new PbxError("That's more buttons than a phone has.");
  const wanted = input.map(validate);

  const current = await raw(ctx.domain, mac);
  const exists = hasLayout(current, mac);
  const keep = exists ? (current["phoneconfiguration-buttons"] as Raw[]).filter((b) => toButton(b).feature && toButton(b).locked) : [];
  const btn = (order: number, b: ButtonInput) => ({
    "phoneconfiguration-button-order": order,
    "phoneconfiguration-button-type": "linekey",
    "phoneconfiguration-button-feature": b.feature,
    "phoneconfiguration-button-target": /^\d+$/.test(b.target) && b.feature !== "speed_dial" ? Number(b.target) : b.target,
    "phoneconfiguration-button-label": b.label,
    "phoneconfiguration-button-locked": null,
    "phoneconfiguration-extra": b.feature === "blf" ? { dynamic: false } : {},
  });
  const buttons: Raw[] = wanted.map((b, i) => btn(i + 1, b));
  let next = wanted.length + 1;
  for (const k of keep) {
    const o = Number(k["phoneconfiguration-button-order"]) || 0;
    buttons.push({ ...k, "phoneconfiguration-button-order": o > wanted.length ? o : next++ });
  }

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
  const sig = (bs: Button[]) => bs.filter((b) => !b.locked).map((b) => `${b.order}:${b.feature}:${b.target}`).join(",");
  const want = sig(wanted.map((b, i) => ({ order: i + 1, feature: b.feature, target: b.target, label: b.label, locked: false })));
  const after = await pbxWrite(ctx, {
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
  return after;
}
