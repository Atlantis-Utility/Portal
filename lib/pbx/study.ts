import "server-only";
import { loadCalls } from "@/lib/inbox";
import { getAttendant, listAttendants } from "./attendants";
import { formatTarget, getForwarding } from "./forwarding";
import { listNumbers } from "./numbers";
import { getQueue, listQueues } from "./queues";
import { listSchedules } from "./schedules";
import { listUsers } from "./users";

/**
 * Study: everything that decides where a call goes on one phone system, read
 * once (read-only) in plain shapes. The assistant plans from it, and the
 * verification rounds compare against it to prove nothing else moved.
 */

export interface Study {
  domain: string;
  at: string;
  numbers: Array<{ number: string; label: string; enabled: boolean; to: string; how: string }>;
  schedules: Array<{ id: string; name: string; type: string; weekly: unknown; dates: unknown; holidays: unknown; usedBy: string[] }>;
  users: Array<{ user: string; kind: string; name: string }>;
  /** Answer rules per extension; null where the phone system refuses to show them. */
  forwarding: Record<string, Array<{ timeframe: string; dnd: boolean; ringOwn: boolean; ringAlso: string[]; always: string; busy: string; noAnswer: string; offline: string }> | null>;
  menus: Array<{ user: string; name: string; schedules: string[]; greeting: { script: string; voice: string } | null; keys: Array<{ key: string; to: string; how: string }>; noKeyPress: string; invalidKey: string; dialByExtension: boolean }>;
  queues: Array<{ queue: string; name: string; strategy: string; ringSeconds: number; agents: string[] }>;
  calls: Array<{ at: string; direction: string; from: string; to: string; answered: boolean; voicemail: boolean; talkSec: number; transfer: string }>;
}

/**
 * Three at a time, retrying a 429 after a pause: the phone system refuses
 * bursts, but reading one extension after another took 15+ seconds on a
 * mid-sized customer. Results keep the order of `items`.
 */
async function each<T, R>(items: T[], fn: (x: T) => Promise<R>, onFail?: (x: T) => R): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const once = async (x: T): Promise<R> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn(x);
      } catch (e) {
        const limited = (e as { status?: number })?.status === 429;
        if (!limited || attempt >= 3) { if (onFail) return onFail(x); throw e; }
        await new Promise((r) => setTimeout(r, 1100 * (attempt + 1)));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, items.length) }, async () => {
    for (let i = next++; i < items.length; i = next++) out[i] = await once(items[i]);
  }));
  return out;
}

export async function study(domain: string, opts: { calls?: boolean } = {}): Promise<Study> {
  const [numbers, schedules, users, attendants, queues] = await Promise.all([
    listNumbers(domain), listSchedules(domain), listUsers(domain), listAttendants(domain), listQueues(domain),
  ]);
  const t = (x: Parameters<typeof formatTarget>[0] | null) => (x ? formatTarget(x) : "");
  const people = users.filter((x) => x.kind !== "attendant");
  const rules = await each(people, (u) => getForwarding(domain, u.user)
    .then((rs) => rs.map((f) => ({ timeframe: f.timeframe, dnd: f.dnd, ringOwn: f.ringOwn, ringAlso: f.ringAlso.map((r) => `${t(r.target)}${r.delay ? ` after ${r.delay}s` : ""}`), always: t(f.always), busy: t(f.busy), noAnswer: t(f.noAnswer), offline: t(f.offline) })))
    // Refused (the "No Portal" 401) = null; a 429 is retried, then null too.
    .catch((e) => { if ((e as { status?: number })?.status === 429) throw e; return null; }), () => null);
  const forwarding: Study["forwarding"] = Object.fromEntries(people.map((u, i) => [u.user, rules[i]]));
  const menus = await each(attendants, async (a) => {
    const d = await getAttendant(domain, a.user);
    return {
      user: a.user, name: a.name, schedules: a.schedules,
      greeting: d.greeting ? { script: d.greeting.script, voice: d.greeting.voice } : null,
      keys: d.menu.keys.map((k) => ({ key: k.key, to: k.to, how: k.application })),
      noKeyPress: d.menu.noKeyPress || "follow key 0", invalidKey: d.menu.invalidKey || "follow key 0",
      dialByExtension: d.menu.dialByExtension.three || d.menu.dialByExtension.four || d.menu.dialByExtension.five,
    };
  });
  const qs = await each(queues, async (q) => {
    const { agents } = await getQueue(domain, q.queue);
    return { queue: q.queue, name: q.name, strategy: q.strategy, ringSeconds: q.ringSeconds, agents: agents.map((a) => a.device || a.user).sort() };
  });
  const calls = opts.calls === false ? [] : (await loadCalls(domain, 14, 40).catch(() => [])).slice(0, 40).map((c) => ({
    at: new Date(c.at).toISOString(), direction: c.direction,
    from: c.fromExtension || c.fromNumber, to: c.toExtension || c.toNumber,
    answered: c.answered, voicemail: c.voicemail, talkSec: c.talkSec,
    transfer: c.transfer ? JSON.stringify(c.transfer) : "",
  }));
  return {
    domain,
    at: new Date().toISOString(),
    numbers: numbers.map((n) => ({ number: n.number, label: n.label, enabled: n.enabled, to: n.route.to ?? "", how: n.route.application ?? n.route.kind })),
    schedules: schedules.map((x) => ({ id: x.id, name: x.name, type: x.type, weekly: x.weekly, dates: x.dates, holidays: x.holidays, usedBy: x.usedBy })),
    users: users.map((u) => ({ user: u.user, kind: u.kind, name: u.name })),
    forwarding,
    menus,
    queues: qs,
    calls,
  };
}

/** Every routing fact as "where = value", for comparing two studies. */
export function facts(st: Study): Map<string, string> {
  const m = new Map<string, string>();
  for (const n of st.numbers) m.set(`number ${n.number}`, `${n.enabled ? "on" : "off"} -> ${n.how} ${n.to}`);
  for (const x of st.schedules) m.set(`schedule ${x.name}`, JSON.stringify([x.weekly, x.dates, x.holidays]));
  for (const [u, rules] of Object.entries(st.forwarding)) if (rules) for (const r of rules) m.set(`forwarding ${u} ${r.timeframe}`, JSON.stringify(r));
  for (const x of st.menus) {
    m.set(`menu ${x.user} greeting`, x.greeting ? `${x.greeting.voice}: ${x.greeting.script}` : "none");
    m.set(`menu ${x.user} keys`, JSON.stringify([x.keys, x.noKeyPress, x.invalidKey, x.dialByExtension]));
  }
  for (const q of st.queues) m.set(`queue ${q.queue}`, JSON.stringify([q.strategy, q.ringSeconds, q.agents]));
  return m;
}

/** What differs between two studies: [where, before, after]. */
export function differences(a: Study, b: Study): Array<[string, string, string]> {
  const fa = facts(a), fb = facts(b);
  return [...new Set([...fa.keys(), ...fb.keys()])].filter((k) => fa.get(k) !== fb.get(k)).map((k) => [k, fa.get(k) ?? "(none)", fb.get(k) ?? "(none)"]);
}
