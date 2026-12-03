import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, pbxWrite, readList } from "./write";

/**
 * Call forwarding: RingLogix "answer rules", one per time frame ("*" is the
 * default, and the only one when no schedules are set up).
 *
 * Verified on a test extension 2026-12-02:
 *  - PUT /users/{u}/answerrules/{timeframe} is a partial update, but it
 *    must carry `enabled: "yes"` (and `is-active`), or RingLogix answers
 *    202 and changes nothing.
 *  - Targets are written "user_102" (an extension), "vmail_198" (a
 *    voicemail box), "queue_500", "aa_<name>", or a plain number.
 *  - Ring-also (simultaneous ring) entries are "<OwnDevices>", "102", or
 *    "102;delay=10" (seconds after the first ring).
 */

export type TargetType = "extension" | "voicemail" | "queue" | "attendant" | "number" | "other";
export interface Target { type: TargetType; value: string }

export interface Forwarding {
  timeframe: string;
  /** False when RingLogix has no rule for this time frame yet. */
  exists: boolean;
  dnd: boolean;
  /** Ring the extension's own phones and apps. */
  ringOwn: boolean;
  /** Ring these too. */
  ringAlso: Array<{ target: Target; delay: number }>;
  always: Target | null;
  busy: Target | null;
  noAnswer: Target | null;
  offline: Target | null;
}

type Raw = Record<string, unknown>;
type Feature = { enabled?: string; parameters?: unknown[] };
const enc = encodeURIComponent;

export function parseTarget(raw: unknown): Target {
  const v = String(raw ?? "").trim();
  const m = /^(user|vmail|queue|aa|phone|park)_(.+)$/.exec(v);
  if (m) {
    const type: TargetType = m[1] === "user" ? "extension" : m[1] === "vmail" ? "voicemail" : m[1] === "queue" ? "queue" : m[1] === "aa" ? "attendant" : "other";
    return { type, value: type === "other" ? v : m[2] };
  }
  if (/^\+?\d{7,15}$/.test(v)) return { type: "number", value: v.replace(/\D/g, "") };
  if (/^\d{2,6}$/.test(v)) return { type: "extension", value: v };
  return { type: "other", value: v };
}

export function formatTarget(t: Target): string {
  const v = t.value.trim();
  switch (t.type) {
    case "extension": return `user_${v}`;
    case "voicemail": return `vmail_${v}`;
    case "queue": return `queue_${v}`;
    case "attendant": return `aa_${v}`;
    case "number": return v.replace(/\D/g, "");
    default: return v;
  }
}

function validTarget(t: Target | null | undefined, what: string): Target | null {
  if (!t || !t.value?.trim()) return null;
  if (t.type === "number" && !/^\d{7,15}$/.test(t.value.replace(/\D/g, ""))) throw new PbxError(`${what}: a phone number is 7 to 15 digits.`);
  if ((t.type === "extension" || t.type === "voicemail" || t.type === "queue") && !/^\d{2,6}$/.test(t.value.trim())) throw new PbxError(`${what}: pick an extension.`);
  return { type: t.type, value: t.value.trim() };
}

function feature(f: unknown): Target | null {
  const x = (f ?? {}) as Feature;
  if (x.enabled !== "yes" || !x.parameters?.length) return null;
  return parseTarget(x.parameters[0]);
}

function toForwarding(x: Raw | undefined, timeframe: string): Forwarding {
  if (!x) return { timeframe, exists: false, dnd: false, ringOwn: true, ringAlso: [], always: null, busy: null, noAnswer: null, offline: null };
  const sim = (x["simultaneous-ring"] ?? {}) as Feature;
  // No ring rule at all rings the extension's own devices; one switched off rings nothing.
  const entries = sim.enabled === "yes" ? (sim.parameters ?? []).map(String) : sim.enabled === "no" ? [] : ["<OwnDevices>"];
  return {
    timeframe,
    exists: true,
    dnd: ((x["do-not-disturb"] ?? {}) as Feature).enabled === "yes",
    ringOwn: entries.includes("<OwnDevices>"),
    ringAlso: entries
      .filter((e) => e !== "<OwnDevices>")
      .map((e) => {
        const [target, ...opts] = e.split(";");
        const delay = Number(/delay=(\d+)/.exec(opts.join(";"))?.[1] ?? 0);
        return { target: parseTarget(target), delay };
      }),
    always: feature(x["forward-always"]),
    busy: feature(x["forward-on-busy"]),
    noAnswer: feature(x["forward-no-answer"]),
    offline: feature(x["forward-when-unregistered"]),
  };
}

async function readRules(domain: string, user: string): Promise<Raw[]> {
  return readList("answerrule", `/domains/${enc(domain)}/users/${enc(user)}/answerrules`);
}

/** Every time frame's forwarding for an extension (the default "*" always listed first). */
export async function getForwarding(domain: string, user: string): Promise<Forwarding[]> {
  const rules = await readRules(domain, user);
  const out = rules.map((r) => toForwarding(r, String(r["time-frame"] ?? "*")));
  if (!out.some((f) => f.timeframe === "*")) out.push(toForwarding(undefined, "*"));
  return out.sort((a, b) => (a.timeframe === "*" ? -1 : b.timeframe === "*" ? 1 : a.timeframe.localeCompare(b.timeframe)));
}

export interface ForwardingInput {
  dnd: boolean;
  ringOwn: boolean;
  ringAlso: Array<{ target: Target; delay?: number }>;
  always: Target | null;
  busy: Target | null;
  noAnswer: Target | null;
  offline: Target | null;
}

function bodyOf(f: ForwardingInput): Record<string, unknown> {
  const also = (f.ringAlso ?? []).map((r) => {
    const t = validTarget(r.target, "Ring also");
    if (!t) return null;
    // Ring-also entries name an extension bare ("102"), like RingLogix's own.
    const base = t.type === "extension" ? t.value : formatTarget(t);
    const delay = Math.max(0, Math.min(120, Math.round(Number(r.delay) || 0)));
    return delay ? `${base};delay=${delay}` : base;
  }).filter((x): x is string => Boolean(x));
  const sim = [...(f.ringOwn ? ["<OwnDevices>"] : []), ...also];
  const fwd = (t: Target | null, what: string) => {
    const v = validTarget(t, what);
    return v ? { enabled: "yes", parameters: [formatTarget(v)] } : { enabled: "no", parameters: [] };
  };
  return {
    enabled: "yes",
    "is-active": true,
    "do-not-disturb": { enabled: f.dnd ? "yes" : "no" },
    "simultaneous-ring": sim.length ? { enabled: "yes", parameters: sim } : { enabled: "no", parameters: [] },
    "forward-always": fwd(f.always, "Forward everything"),
    "forward-on-busy": fwd(f.busy, "When busy"),
    "forward-no-answer": fwd(f.noAnswer, "When there's no answer"),
    "forward-when-unregistered": fwd(f.offline, "When the phones are offline"),
  };
}

const same = (a: Target | null, b: Target | null) => (a ? formatTarget(a) : "") === (b ? formatTarget(b) : "");

export async function setForwarding(ctx: SystemCtx, user: string, timeframe: string, input: ForwardingInput): Promise<Forwarding> {
  const tf = String(timeframe || "*").slice(0, 80);
  const body = bodyOf(input);
  const want = toForwarding(body as Raw, tf);
  const read = async () => (await getForwarding(ctx.domain, user)).find((f) => f.timeframe === tf) ?? toForwarding(undefined, tf);
  return pbxWrite(ctx, {
    resource: "forwarding",
    key: `${user}:${tf}`,
    action: "update",
    summary: `Changed call forwarding on extension ${user}${tf === "*" ? "" : ` (${tf})`}`,
    read,
    write: async () => {
      const exists = (await read()).exists;
      return exists
        ? core("PUT", `/domains/${enc(ctx.domain)}/users/${enc(user)}/answerrules/${enc(tf)}`, body)
        : core("POST", `/domains/${enc(ctx.domain)}/users/${enc(user)}/answerrules`, { ...body, "time-frame": tf, synchronous: "yes" });
    },
    check: (after) =>
      after.dnd === want.dnd && after.ringOwn === want.ringOwn && after.ringAlso.length === want.ringAlso.length &&
      same(after.always, want.always) && same(after.busy, want.busy) && same(after.noAnswer, want.noAnswer) && same(after.offline, want.offline),
  });
}
