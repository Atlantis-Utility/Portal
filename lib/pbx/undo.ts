import "server-only";
import { removeDeskPhone, restorePhone, type PhoneSnapshot } from "@/lib/provisioning";
import { activeGreeting, deleteAudio, listAudio, replaceAudio, setActiveGreeting, type AudioFile, type AudioKind } from "./audio";
import { deleteAttendant, menuGreeting, restoreMenu, setMenuGreeting, getAttendant, type MenuTier } from "./attendants";
import { getButtons, inputsOf, keySig, saveButtons, type Button, type ButtonInput } from "./buttons";
import { logChange, type Change } from "./changes";
import { getForwarding, setForwarding, type Forwarding } from "./forwarding";
import { PbxError, type SystemCtx } from "./guard";
import { addAgent, listAgents, removeAgent, updateAgent, deleteQueue, type Agent } from "./queues";
import { listSms, assignSms, type SmsNumber } from "./texting";
import { core, ok, pbxWrite, readOne, refused } from "./write";

/**
 * Undo: puts a change from the change log back the way it was.
 *
 * Every undo first checks that what's there now is still what the change
 * left behind. If something changed it again since, the undo is refused
 * (undo the later change first) instead of quietly overwriting newer work.
 * The undo goes through the same read-write-confirm path as any change and
 * is logged with action "undo:<id>", which is how the log knows a change
 * has been undone.
 *
 * Some changes can't be put back, and say so: a deleted extension takes its
 * voicemails and devices with it, an uploaded recording isn't kept, a voicemail
 * PIN is never stored.
 */

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
/**
 * JSON with object keys sorted. The change log is jsonb, which stores keys in
 * its own order, so a snapshot read back from it must be compared this way.
 */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Raw).sort(([a], [b]) => a.localeCompare(b))) : x));
const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);

const USER_FIELDS = [
  "name-first-name", "name-last-name", "email", "user-scope", "department", "time-zone", "caller-id-number", "caller-id-name",
  "caller-id-number-emergency", "voicemail-enabled", "email-send-alert-new-voicemail-enabled", "email-send-alert-new-voicemail-behavior",
  "ring-no-answer-timeout-seconds", "directory-name-visible-in-list-enabled",
];
const NUMBER_FIELDS = [
  "enabled", "dial-rule-application", "dial-rule-translation-destination-user", "dial-rule-translation-destination-host",
  "dial-rule-translation-source-name", "dial-rule-parameter", "dial-rule-description",
];
const QUEUE_FIELDS = [
  "description", "callqueue-dispatch-type", "callqueue-agent-dispatch-timeout-seconds", "callqueue-max-wait-timeout-minutes",
  "callqueue-max-current-callers-to-accept-new-callers", "callqueue-require-available-agents-to-accept-new-callers",
  "callqueue-agent-auto-logout-after-missed", "callqueue-max-callback-queueing-hours",
];
const DOMAIN_FIELDS = [
  "description", "caller-id-name", "caller-id-number", "caller-id-number-emergency", "area-code", "time-zone", "music-on-hold-enabled",
  "music-on-hold-randomized-enabled", "music-on-ring-enabled", "recording-configuration", "voicemail-transcription-enabled",
];
const TF_READ_ONLY = ["timeframe-id", "domain", "ordinal-order", "timeframe-parent-id", "timeframe-expiry-datetime", "timeframe-next-observance-datetime", "timeframe-recurrence-rrule", "timeframe-is-v1"];

/** The fields a change actually changed, among the ones that can be put back. */
function changed(before: Raw, after: Raw, fields: string[]): string[] {
  return fields.filter((k) => s(before[k]) !== s(after[k]));
}

/** Why a change can't be undone, or null if it can. */
export function undoBlocker(c: Change): string | null {
  if (!c.ok) return "This change didn't go through, so there's nothing to undo.";
  if (c.action.startsWith("undo:")) return "This is an undo itself; make the change again instead.";
  const before = obj(c.before), after = obj(c.after);
  switch (c.resource) {
    case "user":
      if (c.action === "delete") return "A deleted extension can't be brought back: its voicemails and devices are gone. Set it up again from Phones.";
      if (before && "pinSet" in before) return "A voicemail PIN is never stored, so it can't be put back; set a new one instead.";
      return before && after && changed(before, after, USER_FIELDS).length ? null : "Nothing here to put back.";
    case "forwarding":
      return before ? null : "Nothing here to put back.";
    case "phonenumber":
      return before && after && changed(before, after, NUMBER_FIELDS).length ? null : "Nothing here to put back.";
    case "schedule":
    case "timeframe":
      if (c.action === "create") return after ? null : "Nothing here to put back.";
      return before ? null : "Nothing here to put back.";
    case "callqueue":
      if (c.action === "delete") return "A deleted queue can't be brought back with its agents and history; create it again from Queues.";
      if (c.action === "create") return null;
      return before && after && changed(before, after, QUEUE_FIELDS).length ? null : "Nothing here to put back.";
    case "agent":
      return (c.action === "create" ? after : before) ? null : "Nothing here to put back.";
    case "buttons":
      return Array.isArray(c.before) ? null : "Nothing here to put back.";
    case "greeting":
    case "moh": {
      if (c.key.endsWith(":active")) return typeof c.before === "number" ? null : "Nothing here to put back.";
      if (c.action === "create") return null;
      const f = before as unknown as AudioFile | null;
      if (!f) return "Nothing here to put back.";
      // Typed recordings made through the API come back with no source but their voice.
      return (f.source === "tts" || (!f.source && f.voice)) && f.script ? null : "An uploaded recording isn't kept by the portal, so it can't be put back; upload it again.";
    }
    case "menu":
      if (c.action === "delete") return "A deleted menu can't be brought back from here; create it again from Menus.";
      if (c.action === "create") return null;
      return before ? null : "Nothing here to put back.";
    case "menugreeting": {
      if (c.action === "create") return null;
      const f = before as unknown as AudioFile | null;
      if (!f) return "Nothing here to put back.";
      return (f.source === "tts" || (!f.source && f.voice)) && f.script ? null : "An uploaded greeting isn't kept by the portal, so it can't be put back; upload it again.";
    }
    case "smsnumber":
      return before ? null : "Nothing here to put back.";
    case "domain":
      return before && after && changed(before, after, DOMAIN_FIELDS).length ? null : "Nothing here to put back.";
    case "setup":
    case "replace":
      return after ? null : "Nothing here to put back.";
    case "phone":
    case "retire":
      return before && before.row ? null : "Nothing here to put back.";
    default:
      return "This kind of change can't be undone from here.";
  }
}

const stillAsLeft = (now: boolean) => { if (!now) throw new PbxError("This was changed again since. Undo the later change first, then this one.", 409); };

/** Undoes one change. Returns a sentence for the confirmation. */
export async function undoChange(ctx: SystemCtx, c: Change): Promise<string> {
  const blocker = undoBlocker(c);
  if (blocker) throw new PbxError(blocker, 409);
  const before = obj(c.before) ?? {}, after = obj(c.after) ?? {};
  const d = enc(ctx.domain);
  const action = `undo:${c.id}`;
  const summary = `Undid: ${c.summary}`;
  // Writes made through other modules log as this undo, once each.
  const uctx: SystemCtx = { ...ctx, logAs: { action, summary } };

  switch (c.resource) {
    case "user": {
      const keys = changed(before, after, USER_FIELDS);
      const path = `/domains/${d}/users/${enc(c.key)}`;
      const now = await readOne("user", path);
      if (!now) throw new PbxError(`Extension ${c.key} isn't there any more.`, 404);
      stillAsLeft(keys.every((k) => s(now[k]) === s(after[k])));
      await pbxWrite(ctx, {
        resource: "user", key: c.key, action, summary,
        read: async () => (await readOne("user", path)) ?? {},
        write: () => core("PUT", path, Object.fromEntries(keys.map((k) => [k, before[k] ?? ""]))),
        check: (x) => keys.every((k) => s(x[k]) === s(before[k])),
      });
      return `Extension ${c.key} is back as it was.`;
    }
    case "forwarding": {
      const [user, tf] = [c.key.slice(0, c.key.indexOf(":")), c.key.slice(c.key.indexOf(":") + 1)];
      const b = before as unknown as Forwarding, a = after as unknown as Forwarding;
      const now = (await getForwarding(ctx.domain, user)).find((f) => f.timeframe === tf);
      const sig = (f: Forwarding | undefined) => canon(f ? [f.dnd, f.ringOwn, f.ringAlso, f.always, f.busy, f.noAnswer, f.offline] : null);
      stillAsLeft(sig(now) === sig(a));
      await setForwarding(uctx, user, tf, b);
      return `Forwarding on ${user} is back as it was.`;
    }
    case "phonenumber": {
      const path = `/domains/${d}/phonenumbers/${enc(c.key)}`;
      const keys = changed(before, after, NUMBER_FIELDS);
      const now = await readOne("phonenumber", path);
      if (!now) throw new PbxError(`${c.key} isn't on this phone system any more.`, 404);
      stillAsLeft(keys.every((k) => s(now[k]) === s(after[k])));
      const body = Object.fromEntries(NUMBER_FIELDS.map((k) => [k, before[k] ?? now[k] ?? ""]));
      await pbxWrite(ctx, {
        resource: "phonenumber", key: c.key, action, summary,
        read: async () => (await readOne("phonenumber", path)) ?? {},
        write: () => core("PUT", path, body),
        check: (x) => keys.every((k) => s(x[k]) === s(before[k])),
      });
      return `${c.key} rings where it did before.`;
    }
    case "schedule":
    case "timeframe": {
      const list = `/domains/${d}/timeframes`;
      if (c.action === "create") {
        const id = s(after["timeframe-id"]);
        if (!id) throw new PbxError("Can't tell which timeframe that was.");
        await pbxWrite(ctx, {
          resource: "timeframe", key: id, action, summary,
          read: async () => { const r = await core("GET", `${list}/${enc(id)}`); const x = obj(Array.isArray(r.data) ? r.data[0] : r.data); return ok(r.status) && x && s(x["timeframe-id"]) === id ? x : null; },
          write: () => core("DELETE", `${list}/${enc(id)}`),
          check: (x) => x === null,
        });
        return `The timeframe ${s(after["timeframe-name"])} is removed again.`;
      }
      // Put back days and dates (update), or recreate (delete).
      const clean = (arr: unknown) => (Array.isArray(arr) ? arr.map((e) => Object.fromEntries(Object.entries(obj(e) ?? {}).filter(([k]) => !TF_READ_ONLY.includes(k)))) : undefined);
      const body: Raw = { "timeframe-name": before["timeframe-name"], "timeframe-type": before["timeframe-type"] };
      for (const k of ["timeframe-days-of-week-array", "timeframe-specific-dates-array", "timeframe-holiday-array"]) if (before[k]) body[k] = clean(before[k]);
      if (c.action === "delete") {
        const exists = (await (async () => { const r = await core("GET", list); return Array.isArray(r.data) ? (r.data as Raw[]) : []; })()).some((t) => s(t["timeframe-name"]) === s(before["timeframe-name"]));
        if (exists) throw new PbxError(`There's a timeframe called ${s(before["timeframe-name"])} again already.`, 409);
        await pbxWrite(ctx, {
          resource: "timeframe", key: s(before["timeframe-name"]), action, summary,
          read: async () => { const r = await core("GET", list); return (Array.isArray(r.data) ? (r.data as Raw[]) : []).find((t) => s(t["timeframe-name"]) === s(before["timeframe-name"])) ?? null; },
          write: () => core("POST", list, { synchronous: "yes", ...body }),
          check: (x) => x !== null,
        });
        return `The timeframe ${s(before["timeframe-name"])} is back.`;
      }
      const path = `${list}/${enc(c.key)}`;
      const now = await readOne("timeframe", path);
      if (!now) throw new PbxError("That timeframe isn't there any more.", 404);
      // Only the hours and dates themselves: RingLogix adjusts its own bookkeeping fields after a save.
      const days = (x: Raw) => canon(
        (clean(x["timeframe-days-of-week-array"]) ?? clean(x["timeframe-specific-dates-array"]) ?? []).map((e) =>
          Object.fromEntries(Object.entries(e).filter(([k]) => /^timeframe-(weekly|specific-dates)-/.test(k)).sort())));
      stillAsLeft(days(now) === days(after));
      await pbxWrite(ctx, {
        resource: "timeframe", key: c.key, action, summary,
        read: async () => (await readOne("timeframe", path)) ?? {},
        write: () => core("PUT", path, body),
        check: (x) => days(x) === days(before),
      });
      return `The timeframe ${s(before["timeframe-name"])} is back as it was.`;
    }
    case "callqueue": {
      if (c.action === "create") {
        await deleteQueue(uctx, c.key);
        return `Queue ${c.key} is removed again.`;
      }
      const path = `/domains/${d}/callqueues/${enc(c.key)}`;
      const keys = changed(before, after, QUEUE_FIELDS);
      const now = await readOne("callqueue", path);
      if (!now) throw new PbxError(`Queue ${c.key} isn't there any more.`, 404);
      stillAsLeft(keys.every((k) => s(now[k]) === s(after[k])));
      await pbxWrite(ctx, {
        resource: "callqueue", key: c.key, action, summary,
        read: async () => (await readOne("callqueue", path)) ?? {},
        write: async () => {
          let res = await core("PUT", path, Object.fromEntries(keys.map((k) => [k, before[k]])));
          const x = (await readOne("callqueue", path)) ?? {};
          for (const k of keys) if (s(x[k]) !== s(before[k])) res = await core("PUT", path, { [k]: before[k] });
          return res;
        },
        check: (x) => keys.every((k) => s(x[k]) === s(before[k])),
      });
      return `Queue ${c.key} is back as it was.`;
    }
    case "agent": {
      const q = c.key.slice(0, c.key.indexOf(":"));
      const id = c.key.slice(c.key.indexOf(":") + 1);
      const now = (await listAgents(ctx.domain, q)).find((a) => a.id === id) ?? null;
      if (c.action === "create") {
        if (!now) throw new PbxError("That agent isn't in the queue any more.", 404);
        await removeAgent(uctx, q, id);
      } else if (c.action === "delete") {
        if (now) throw new PbxError("That agent is in the queue again already.", 409);
        const b = before as unknown as Agent;
        await addAgent(uctx, q, b.device ? { device: b.device } : { user: b.user || id.split("@")[0] });
        await updateAgent(uctx, q, id, { loggedIn: b.loggedIn, order: b.order, wrapUp: b.wrapUp }).catch(() => null);
      } else {
        if (!now) throw new PbxError("That agent isn't in the queue any more.", 404);
        const a = after as unknown as Agent, b = before as unknown as Agent;
        stillAsLeft(now.loggedIn === a.loggedIn && now.order === a.order && now.wrapUp === a.wrapUp);
        await updateAgent(uctx, q, id, {
          ...(b.loggedIn !== a.loggedIn ? { loggedIn: b.loggedIn } : {}),
          ...(b.order !== a.order ? { order: b.order } : {}),
          ...(b.wrapUp !== a.wrapUp ? { wrapUp: b.wrapUp } : {}),
        });
      }
      return `Queue ${q} is back as it was.`;
    }
    case "buttons": {
      const mac = c.key;
      // Older entries used `locked` for "kept"; inputsOf reads both shapes.
      const before = inputsOf(c.before as Array<Partial<Button>>);
      const left = inputsOf(Array.isArray(c.after) ? (c.after as Array<Partial<Button>>) : []);
      const now = inputsOf((await getButtons(ctx.domain, mac)).buttons);
      const sig = (bs: ButtonInput[]) => bs.map((x, i) => (x.feature ? keySig({ order: i + 1, feature: x.feature, target: x.target, locked: Boolean(x.locked) }) : "")).filter(Boolean).join(",");
      const plain = (bs: ButtonInput[]) => bs.map((x, i) => (x.feature ? `${i + 1}:${x.feature}:${x.feature === "queue_status" ? "" : x.target}` : "")).filter(Boolean).join(",");
      // Padlocks weren't logged before 2026-12-04; compare without them then.
      const oldEntry = (c.after as Array<Partial<Button>> | null)?.some((x) => x.kept === undefined);
      stillAsLeft(oldEntry ? plain(now) === plain(left) : sig(now) === sig(left));
      const b = before.filter((x) => x.feature);
      if (!b.length) {
        await pbxWrite(ctx, {
          resource: "buttons", key: mac, action, summary,
          read: async () => (await getButtons(ctx.domain, mac)).exists,
          write: () => core("DELETE", `/domains/${d}/phoneconfiguration/${enc(mac)}`),
          check: (exists) => !exists,
        });
      } else {
        await saveButtons(uctx, mac, "", before);
      }
      return "The phone's buttons are back as they were.";
    }
    case "greeting":
    case "moh": {
      const kind = c.resource as AudioKind;
      const [owner, idx] = c.key.split(":");
      const user = owner === "domain" ? undefined : owner;
      if (idx === "active") {
        const now = await activeGreeting(ctx.domain, owner);
        stillAsLeft(now === Number(c.after));
        await setActiveGreeting(uctx, owner, Number(c.before));
        return `Extension ${owner} plays the greeting it did before.`;
      }
      const index = Number(idx);
      const files = await listAudio(ctx.domain, kind, user);
      const now = files.find((f) => f.index === index);
      if (c.action === "create") {
        if (!now) throw new PbxError("That recording isn't there any more.", 404);
        await deleteAudio(uctx, kind, index, user);
      } else {
        const f = before as unknown as AudioFile;
        if (c.action === "update") {
          if (!now) throw new PbxError("That recording isn't there any more.", 404);
          stillAsLeft(now.script === (after as unknown as AudioFile).script);
          await replaceAudio(uctx, kind, index, { script: f.script, voice: f.voice }, user);
        } else {
          if (now) throw new PbxError(`Recording ${index} is in use again; delete it first.`, 409);
          const path = kind === "greeting" ? `/domains/${d}/users/${enc(owner)}/greetings` : user ? `/domains/${d}/users/${enc(user)}/moh` : `/domains/${d}/moh`;
          await pbxWrite(ctx, {
            resource: kind, key: c.key, action, summary,
            read: async () => (await listAudio(ctx.domain, kind, user)).find((x) => x.index === index) ?? null,
            write: () => core("POST", path, { synchronous: "yes", index, script: f.script, voice_id: f.voice || "en-US-Wavenet-C", voice_language: (f.voice || "en-US").slice(0, 5) }),
            check: (x) => x !== null,
          });
          return "The recording is back.";
        }
      }
      return "The recording is back as it was.";
    }
    case "menu": {
      if (c.action === "create") {
        await deleteAttendant(uctx, c.key);
        return `The menu ${c.key} is removed again.`;
      }
      const b = before as unknown as MenuTier, a = after as unknown as MenuTier;
      const now = (await getAttendant(ctx.domain, c.key)).menu;
      const sig = (m: MenuTier) => canon([m.keys.map((k) => `${k.key}:${k.application}:${k.to}`).sort(), m.invalidKey, m.noKeyPress, m.dialByExtension]);
      stillAsLeft(sig(now) === sig(a));
      await restoreMenu(uctx, c.key, b);
      return `The menu ${c.key} is back as it was.`;
    }
    case "menugreeting": {
      const user = c.key.split(":")[0];
      const { index, file } = await menuGreeting(ctx.domain, user);
      if (c.action === "create") {
        if (!file) throw new PbxError("That greeting isn't there any more.", 404);
        await deleteAudio(uctx, "greeting", index, user);
      } else {
        const f = before as unknown as AudioFile;
        stillAsLeft(Boolean(file) && file!.script === (after as unknown as AudioFile).script);
        await setMenuGreeting(uctx, user, { script: f.script, voice: f.voice });
      }
      return `The menu ${user}'s greeting is back as it was.`;
    }
    case "smsnumber": {
      const b = before as unknown as SmsNumber, a = after as unknown as SmsNumber;
      const now = (await listSms(ctx.domain)).find((x) => x.number === c.key);
      if (!now) throw new PbxError(`${c.key} isn't a texting number any more.`, 404);
      stillAsLeft(now.dest === a.dest && now.application === a.application);
      await assignSms(uctx, c.key, { application: b.application === "callqueue" ? "callqueue" : "user", dest: b.dest });
      return `Texts to ${c.key} go where they did before.`;
    }
    case "domain": {
      const path = `/domains/${d}`;
      const keys = changed(before, after, DOMAIN_FIELDS);
      const now = await readOne("domain", path);
      if (!now) throw new PbxError("Can't read this phone system.", 404);
      stillAsLeft(keys.every((k) => s(now[k]).toLowerCase() === s(after[k]).toLowerCase()));
      await pbxWrite(ctx, {
        resource: "domain", key: ctx.domain, action, summary,
        read: async () => (await readOne("domain", path)) ?? {},
        write: () => core("PUT", path, Object.fromEntries(keys.map((k) => [k, before[k]]))),
        check: (x) => keys.every((k) => s(x[k]).toLowerCase() === s(before[k]).toLowerCase()),
      });
      return "The phone system's settings are back as they were.";
    }
    case "setup": {
      const mac = s(after.mac);
      if (mac) await removeDeskPhone(ctx.domain, mac).catch((e) => { if (!/isn't set up/.test((e as Error).message)) throw e; });
      if (after.created) {
        const res = await core("DELETE", `/domains/${d}/users/${enc(s(after.extension))}`);
        if (!ok(res.status) && res.status !== 404) refused("user", "delete", res);
      }
      await logChange(ctx, { resource: "setup", key: c.key, action, summary });
      return after.created ? `Extension ${s(after.extension)} and its phone are removed again.` : "The phone is removed again.";
    }
    case "replace": {
      await removeDeskPhone(ctx.domain, s(after.mac));
      await logChange(ctx, { resource: "replace", key: c.key, action, summary });
      return "The new phone is removed; the old one is configured as before.";
    }
    case "phone":
    case "retire": {
      const phone = await restorePhone(ctx.domain, before as unknown as PhoneSnapshot);
      await logChange(ctx, { resource: c.resource, key: c.key, action, summary, after: phone });
      return "The phone is set up again, as it was.";
    }
  }
  throw new PbxError("This kind of change can't be undone from here.", 409);
}
