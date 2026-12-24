import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, pbxWrite, readList, readOne } from "./write";

/**
 * Voicemail greetings (per extension) and music on hold (per domain, or
 * per extension), from text-to-speech or an uploaded file.
 *
 * Verified on a test extension 2026-12-03: POST /users/{u}/greetings and
 * /moh with {synchronous: "yes", script, voice_id, voice_language} (TTS) or
 * {script, convert: "yes", encoding, base64_file} (upload) answer 200 with
 * the new file; PUT /greetings/{index} replaces one; DELETE removes it.
 * A POST without `index` overwrote slot 1, so the next free slot is always
 * named. The greeting that plays is the user's `voicemail-greeting-index`
 * (0 = RingLogix's own "is not available"). Files play through
 * /api/pbx/audio, never by their signed URL.
 */

export type AudioKind = "greeting" | "moh";

export interface AudioFile {
  index: number;
  filename: string;
  script: string;
  source: string;
  voice: string;
  seconds: number;
  createdAt: string;
}

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

function base(domain: string, kind: AudioKind, user?: string): string {
  const d = `/domains/${enc(domain)}`;
  if (kind === "greeting") {
    if (!user) throw new PbxError("Whose greeting?");
    return `${d}/users/${enc(user)}/greetings`;
  }
  return user ? `${d}/users/${enc(user)}/moh` : `${d}/moh`;
}

function toFile(x: Raw): AudioFile {
  return {
    index: Number(x["ordinal-order"] ?? x.index) || 0,
    filename: s(x.filename),
    script: s(x["file-script-text"] ?? x.moh_script).replace(/;[.,]*\s*/g, " ").trim(),
    source: s(x["file-source"] ?? x.source_type),
    voice: s(x["text-to-speech-voice-id"] ?? x.voice_id),
    seconds: Number(x["file-duration-seconds"] ?? x.length) || 0,
    createdAt: s(x["created-datetime"] ?? x.filedate),
  };
}

export async function listAudio(domain: string, kind: AudioKind, user?: string): Promise<AudioFile[]> {
  const rows = await readList(kind, base(domain, kind, user));
  return rows.map(toFile).sort((a, b) => a.index - b.index);
}

/** The signed URL of one file, for the audio route only. */
export async function audioUrl(domain: string, kind: AudioKind, index: number, user?: string): Promise<string | null> {
  const rows = await readList(kind, base(domain, kind, user));
  const x = rows.find((r) => Number(r["ordinal-order"] ?? r.index) === index);
  const url = s(x?.["file-access-url"] ?? x?.remotepath);
  return /^https:\/\/[\w.-]+\.ringlogix\.com\//.test(url) ? url : null;
}

export interface AudioInput {
  /** Text to speak, or a label for an upload. */
  script: string;
  voice?: string;
  /** An uploaded file: base64 and its type. */
  file?: { base64: string; type: string };
}

export function audioBody(input: AudioInput, index?: number): Raw {
  const script = s(input.script).replace(/[\r\n]+/g, " ").trim().slice(0, 1500);
  if (!script) throw new PbxError(input.file ? "Give the recording a name." : "Type what it should say.");
  const b: Raw = { synchronous: "yes", script };
  if (index !== undefined) b.index = index;
  if (input.file) {
    if (!/^audio\/(wav|x-wav|wave|mpeg|mp3)$/.test(input.file.type)) throw new PbxError("Upload a WAV or MP3 file.");
    const size = Math.floor((input.file.base64.length * 3) / 4);
    // Vercel refuses request bodies over 4.5 MB, and base64 adds a third.
    if (size > 3 * 1024 * 1024) throw new PbxError("That file is over 3 MB; trim it or save it as MP3.");
    Object.assign(b, { convert: "yes", encoding: input.file.type.includes("mp") ? "audio/mpeg" : "audio/wav", base64_file: input.file.base64.replace(/\s+/g, "") });
  } else {
    const voice = s(input.voice || "en-US-Wavenet-C");
    if (!/^[\w-]{3,60}$/.test(voice)) throw new PbxError("Pick a voice.");
    // "en-US-Wavenet-C" / "en-US_AllisonVoice" carry their language; "Matthew",
    // "Joanna"… don't, and a made-up language ("Matth") is refused with a 400.
    const lang = /^[a-z]{2}[-_][A-Z]{2}/.test(voice) ? voice.slice(0, 5).replace("_", "-") : "en-US";
    Object.assign(b, { voice_id: voice, voice_language: lang });
  }
  return b;
}

const label = (kind: AudioKind, user?: string) => (kind === "greeting" ? `the greeting for ${user}` : user ? `hold music for ${user}` : "the hold music");

export async function addAudio(ctx: SystemCtx, kind: AudioKind, input: AudioInput, user?: string): Promise<AudioFile> {
  const path = base(ctx.domain, kind, user);
  const existing = await listAudio(ctx.domain, kind, user);
  const index = Math.max(0, ...existing.map((f) => f.index)) + 1;
  if (index > 99) throw new PbxError("There are too many recordings already; delete one first.");
  const payload = audioBody(input, index);
  const after = await pbxWrite(ctx, {
    resource: kind,
    key: `${user ?? "domain"}:${index}`,
    action: "create",
    summary: `Added ${input.file ? "a recording" : "a text-to-speech recording"} to ${label(kind, user)}`,
    read: async () => (await listAudio(ctx.domain, kind, user)).find((f) => f.index === index) ?? null,
    write: () => core("POST", path, payload),
    check: (f) => f !== null,
  });
  return after as AudioFile;
}

export async function replaceAudio(ctx: SystemCtx, kind: AudioKind, index: number, input: AudioInput, user?: string): Promise<AudioFile> {
  const path = `${base(ctx.domain, kind, user)}/${index}`;
  const payload = audioBody(input);
  const after = await pbxWrite(ctx, {
    resource: kind,
    key: `${user ?? "domain"}:${index}`,
    action: "update",
    summary: `Replaced recording ${index} of ${label(kind, user)}`,
    read: async () => {
      const f = (await listAudio(ctx.domain, kind, user)).find((x) => x.index === index);
      if (!f) throw new PbxError("That recording isn't there any more.", 404);
      return f;
    },
    write: () => core("PUT", path, payload),
    check: (f) => f.script === s(payload.script).trim() || Boolean(input.file),
  });
  return after;
}

export async function deleteAudio(ctx: SystemCtx, kind: AudioKind, index: number, user?: string): Promise<void> {
  await pbxWrite(ctx, {
    resource: kind,
    key: `${user ?? "domain"}:${index}`,
    action: "delete",
    summary: `Deleted recording ${index} of ${label(kind, user)}`,
    read: async () => (await listAudio(ctx.domain, kind, user)).find((f) => f.index === index) ?? null,
    write: () => core("DELETE", `${base(ctx.domain, kind, user)}/${index}`),
    check: (f) => f === null,
  });
}

/** Which greeting plays (0 = RingLogix's standard "not available" message). */
export async function activeGreeting(domain: string, user: string): Promise<number> {
  const x = await readOne("user", `/domains/${enc(domain)}/users/${enc(user)}`);
  return Number(x?.["voicemail-greeting-index"]) || 0;
}

export async function setActiveGreeting(ctx: SystemCtx, user: string, index: number): Promise<number> {
  const i = Math.max(0, Math.round(Number(index)));
  return pbxWrite(ctx, {
    resource: "greeting",
    key: `${user}:active`,
    action: "update",
    summary: i ? `Extension ${user} now plays greeting ${i}` : `Extension ${user} now plays the standard greeting`,
    read: () => activeGreeting(ctx.domain, user),
    write: () => core("PUT", `/domains/${enc(ctx.domain)}/users/${enc(user)}`, { "voicemail-greeting-index": i }),
    check: (now) => now === i,
  });
}

export interface Voice { id: string; gender: string; language: string }

/** Text-to-speech voices RingLogix offers (asked as any extension on the domain). */
export async function listVoices(domain: string, user: string, language = "en-US"): Promise<Voice[]> {
  const rows = await readList("voice", `/domains/${enc(domain)}/users/${enc(user)}/voices/${enc(language)}`);
  return rows.map((v) => ({ id: s(v.id), gender: s(v.gender), language: s(v.languageCode) })).filter((v) => v.id);
}
