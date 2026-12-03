import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, pbxWrite, readList, readOne } from "./write";

/**
 * The phone system's own settings (RingLogix "domain"): company caller ID,
 * 911 callback number, area code, time zone, hold music and recording.
 * PUT /domains/{d} is a partial update answering 202 (verified 2026-12-03
 * with a no-op). Emergency (E911) addresses can't be created through the
 * API here: validating one answers "Vendor not configured", so they're
 * listed only.
 */

export interface DomainSettings {
  domain: string;
  description: string;
  callerIdName: string;
  callerIdNumber: string;
  emergencyNumber: string;
  areaCode: number;
  timeZone: string;
  holdMusic: boolean;
  holdMusicShuffle: boolean;
  musicWhileRinging: boolean;
  recording: string;
  voicemailTranscription: string;
  usersConfigured: number;
  maxOutsideCalls: number;
  emergencyAddressId: string;
}

export interface Address { id: string; name: string; caller: string; line1: string; line2: string; city: string; state: string; zip: string }

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const yes = (v: unknown) => v === "yes";

function toSettings(x: Raw): DomainSettings {
  return {
    domain: s(x.domain),
    description: s(x.description),
    callerIdName: s(x["caller-id-name"]),
    callerIdNumber: s(x["caller-id-number"]),
    emergencyNumber: s(x["caller-id-number-emergency"]),
    areaCode: Number(x["area-code"]) || 0,
    timeZone: s(x["time-zone"]),
    holdMusic: yes(x["music-on-hold-enabled"]),
    holdMusicShuffle: yes(x["music-on-hold-randomized-enabled"]),
    musicWhileRinging: yes(x["music-on-ring-enabled"]),
    recording: s(x["recording-configuration"]),
    voicemailTranscription: s(x["voicemail-transcription-enabled"]),
    usersConfigured: Number(x["count-users-configured"]) || 0,
    maxOutsideCalls: Number(x["limits-max-active-calls-offnet"]) || 0,
    emergencyAddressId: s(x["emergency-address-id"]),
  };
}

async function readDomain(domain: string): Promise<Raw> {
  const x = await readOne("domain", `/domains/${enc(domain)}`);
  if (!x) throw new PbxError("RingLogix doesn't have this phone system.", 404);
  return x;
}

export async function getSettings(domain: string): Promise<{ settings: DomainSettings; addresses: Address[] }> {
  const [x, rows] = await Promise.all([readDomain(domain), readList("address", `/domains/${enc(domain)}/addresses`).catch(() => [])]);
  return {
    settings: toSettings(x),
    addresses: rows.map((a) => ({
      id: s(a["emergency-address-id"] ?? a.address_id), name: s(a["address-name"] ?? a.address_name), caller: s(a["caller-name"] ?? a.caller_name),
      line1: s(a["address-line-1"] ?? a.address_line_1), line2: s(a["address-line-2"] ?? a.address_line_2), city: s(a["address-city"] ?? a.city),
      state: s(a["address-state-province-abbreviation"] ?? a.state_code), zip: s(a["address-postal-code"] ?? a.zip),
    })),
  };
}

export const RECORDING = ["no", "yes", "yes-with-transcription", "yes-with-transcription-and-sentiment"];
export const TRANSCRIPTION = ["no", "Deepgram", "Google"];

export interface SettingsPatch {
  description?: string;
  callerIdName?: string;
  callerIdNumber?: string;
  emergencyNumber?: string;
  areaCode?: number;
  timeZone?: string;
  holdMusic?: boolean;
  holdMusicShuffle?: boolean;
  musicWhileRinging?: boolean;
  recording?: string;
  voicemailTranscription?: string;
}

export async function updateSettings(ctx: SystemCtx, p: SettingsPatch): Promise<DomainSettings> {
  const f: Raw = {};
  const digits = (v: unknown) => s(v).replace(/\D/g, "").slice(0, 15);
  if (p.description !== undefined) f.description = s(p.description).replace(/[\r\n"]/g, " ").trim().slice(0, 60);
  if (p.callerIdName !== undefined) f["caller-id-name"] = s(p.callerIdName).replace(/[\r\n"]/g, " ").trim().slice(0, 30);
  if (p.callerIdNumber !== undefined) {
    if (!/^\d{10,11}$/.test(digits(p.callerIdNumber))) throw new PbxError("The caller ID number is a 10-digit number.");
    f["caller-id-number"] = digits(p.callerIdNumber);
  }
  if (p.emergencyNumber !== undefined) {
    if (!/^\d{10,11}$/.test(digits(p.emergencyNumber))) throw new PbxError("The 911 callback number is a 10-digit number.");
    f["caller-id-number-emergency"] = digits(p.emergencyNumber);
  }
  if (p.areaCode !== undefined) {
    const a = Math.round(Number(p.areaCode));
    if (!(a >= 200 && a <= 999)) throw new PbxError("An area code is 3 digits.");
    f["area-code"] = a;
  }
  if (p.timeZone !== undefined) f["time-zone"] = s(p.timeZone).slice(0, 40);
  if (p.holdMusic !== undefined) f["music-on-hold-enabled"] = p.holdMusic ? "yes" : "no";
  if (p.holdMusicShuffle !== undefined) f["music-on-hold-randomized-enabled"] = p.holdMusicShuffle ? "yes" : "no";
  if (p.musicWhileRinging !== undefined) f["music-on-ring-enabled"] = p.musicWhileRinging ? "yes" : "no";
  if (p.recording !== undefined) {
    if (!RECORDING.includes(p.recording)) throw new PbxError("Pick a recording option.");
    f["recording-configuration"] = p.recording;
  }
  if (p.voicemailTranscription !== undefined) {
    if (!TRANSCRIPTION.includes(p.voicemailTranscription)) throw new PbxError("Pick a transcription option.");
    f["voicemail-transcription-enabled"] = p.voicemailTranscription;
  }
  if (!Object.keys(f).length) throw new PbxError("Nothing to change.");
  const after = await pbxWrite(ctx, {
    resource: "domain",
    key: ctx.domain,
    action: "update",
    summary: `Changed phone system settings: ${Object.keys(p).join(", ")}`,
    read: () => readDomain(ctx.domain),
    write: () => core("PUT", `/domains/${enc(ctx.domain)}`, f),
    check: (x) => Object.entries(f).every(([k, v]) => s(x[k]).toLowerCase() === s(v).toLowerCase()),
  });
  return toSettings(after);
}
