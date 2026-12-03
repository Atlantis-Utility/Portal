import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, pbxWrite, readList, readOne } from "./write";

/**
 * Phone numbers (DIDs) and where each one rings.
 *
 * A number is a dial rule: `dial-rule-application` says how (to-user-
 * residential is what RingLogix's portal writes for an extension, queue or
 * auto attendant, since those are all users; to-voicemail-residential for
 * a voicemail box; to-connection for a fax server or trunk), and
 * `dial-rule-translation-destination-user` says where. PUT
 * /phonenumbers/{n} needs the destination every time; verified 2026-12-02
 * by changing a label and restoring it (the number read back identical).
 */

export type RouteKind = "user" | "voicemail" | "hangup" | "other";
export interface NumberRoute { kind: RouteKind; to: string; application: string }

export interface PhoneNumber {
  number: string;
  label: string;
  enabled: boolean;
  route: NumberRoute;
}

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

function routeOf(x: Raw): NumberRoute {
  const application = s(x["dial-rule-application"]);
  const to = s(x["dial-rule-translation-destination-user"]);
  if (application === "hangup") return { kind: "hangup", to: "", application };
  if (/^to-voicemail/.test(application)) return { kind: "voicemail", to, application };
  if (/^to-user/.test(application) || application === "to-callqueue") return { kind: "user", to, application };
  return { kind: "other", to, application };
}

function toNumber(x: Raw): PhoneNumber {
  return { number: s(x.phonenumber), label: s(x["dial-rule-description"]), enabled: x.enabled !== "no", route: routeOf(x) };
}

export async function listNumbers(domain: string): Promise<PhoneNumber[]> {
  const rows = await readList("phonenumber", `/domains/${enc(domain)}/phonenumbers`);
  return rows.map(toNumber).sort((a, b) => a.number.localeCompare(b.number));
}

export interface NumberPatch {
  label?: string;
  enabled?: boolean;
  /** Ring an extension (person, queue, auto attendant or route), a voicemail box, or hang up. */
  route?: { kind: "user" | "voicemail" | "hangup"; to?: string };
}

export async function updateNumber(ctx: SystemCtx, number: string, patch: NumberPatch): Promise<PhoneNumber> {
  const n = s(number).replace(/\D/g, "");
  const path = `/domains/${enc(ctx.domain)}/phonenumbers/${enc(n)}`;
  const current = await readOne("phonenumber", path);
  if (!current) throw new PbxError(`${n} isn't on this phone system.`, 404);

  // Everything RingLogix needs, starting from what's there now.
  const body: Raw = {
    enabled: current.enabled ?? "yes",
    "dial-rule-application": current["dial-rule-application"],
    "dial-rule-translation-destination-user": current["dial-rule-translation-destination-user"],
    "dial-rule-translation-destination-host": current["dial-rule-translation-destination-host"],
    "dial-rule-translation-source-name": current["dial-rule-translation-source-name"],
    "dial-rule-parameter": current["dial-rule-parameter"] ?? "",
    "dial-rule-description": current["dial-rule-description"] ?? "",
  };
  const what: string[] = [];
  if (patch.label !== undefined) { body["dial-rule-description"] = s(patch.label).replace(/[\r\n]/g, " ").trim().slice(0, 60); what.push("label"); }
  if (patch.enabled !== undefined) { body.enabled = patch.enabled ? "yes" : "no"; what.push(patch.enabled ? "switched on" : "switched off"); }
  if (patch.route) {
    const r = patch.route;
    const was = routeOf(current);
    if (r.kind === "hangup") {
      body["dial-rule-application"] = "hangup";
      body["dial-rule-translation-destination-user"] = "[*]";
    } else {
      const to = s(r.to).trim();
      if (!/^[\w.-]{2,20}$/.test(to)) throw new PbxError("Pick where the number should ring.");
      // Keep RingLogix's own flavour of "to an extension" if it already used one.
      body["dial-rule-application"] = r.kind === "voicemail"
        ? "to-voicemail-residential"
        : was.kind === "user" ? was.application : "to-user-residential";
      body["dial-rule-translation-destination-user"] = to;
    }
    // A number that rings our own users is routed within the domain.
    if (!s(body["dial-rule-translation-destination-host"]) || s(body["dial-rule-translation-destination-host"]) === "[*]") body["dial-rule-translation-destination-host"] = ctx.domain;
    what.push("where it rings");
  }
  if (!what.length) throw new PbxError("Nothing to change.");

  const after = await pbxWrite(ctx, {
    resource: "phonenumber",
    key: n,
    action: "update",
    summary: `Changed ${n}: ${what.join(", ")}`,
    read: async () => (await readOne("phonenumber", path)) ?? {},
    write: () => core("PUT", path, body),
    check: (x) => ["enabled", "dial-rule-application", "dial-rule-translation-destination-user", "dial-rule-description"].every((k) => s(x[k]) === s(body[k])),
  });
  return toNumber(after);
}
