import "server-only";
import { loadLiveCalls } from "@/lib/inbox";
import { listDeskPhones } from "@/lib/provisioning";
import { listChanges } from "./changes";
import { listUsers } from "./users";
import { readList } from "./write";

/**
 * A phone system at a glance, and what needs attention: phones that have
 * gone offline, queues nobody is logged in to, numbers that ring nowhere.
 */

export interface Overview {
  people: number;
  phones: { total: number; online: number; offline: Array<{ mac: string; extension: string; name: string; model: string; serial: string; lastOnline: string | null }> };
  queues: { total: number; empty: Array<{ queue: string; name: string; waiting: number }> };
  numbers: { total: number; unrouted: Array<{ number: string; label: string }> };
  liveCalls: number;
  recent: Array<{ summary: string; by: string; at: string; ok: boolean }>;
}

const enc = encodeURIComponent;

export async function overview(accountId: string, domain: string): Promise<Overview> {
  const [users, phones, queues, numbers, live, changes] = await Promise.all([
    listUsers(domain),
    listDeskPhones(domain),
    readList("callqueue", `/domains/${enc(domain)}/callqueues`),
    readList("phonenumber", `/domains/${enc(domain)}/phonenumbers`),
    loadLiveCalls(domain).catch(() => []),
    listChanges(accountId, 6).catch(() => ({ changes: [], missing: true })),
  ]);
  const names = new Map(users.map((u) => [u.user, u.name]));
  // Park spots are queues too, and nobody logs in to them.
  const realQueues = queues.filter((q) => !/^park/i.test(String(q.description ?? "")) && !/^7[1-4]\d$/.test(String(q.callqueue ?? "")));
  return {
    people: users.filter((u) => u.kind === "person").length,
    phones: {
      total: phones.length,
      online: phones.filter((p) => p.registered).length,
      offline: phones
        .filter((p) => !p.registered && !p.replacedBy)
        .map((p) => ({ mac: p.mac, extension: p.extension, name: names.get(p.extension) ?? "", model: p.model, serial: p.serial, lastOnline: p.lastOnline }))
        .sort((a, b) => a.extension.localeCompare(b.extension, undefined, { numeric: true })),
    },
    queues: {
      total: realQueues.length,
      empty: realQueues
        .filter((q) => Number(q.agent_loggedin_count ?? q["callqueue-count-agents-available"] ?? 0) === 0)
        .map((q) => ({ queue: String(q.callqueue), name: String(q.description ?? ""), waiting: Number(q["active-queued-calls-total-current"] ?? 0) })),
    },
    numbers: {
      total: numbers.length,
      unrouted: numbers
        .filter((n) => n.enabled === "no" || !String(n["dial-rule-translation-destination-user"] ?? "").trim())
        .map((n) => ({ number: String(n.phonenumber), label: String(n["dial-rule-description"] ?? "") })),
    },
    liveCalls: live.length,
    recent: changes.changes.map((c) => ({ summary: c.summary, by: c.by, at: c.at, ok: c.ok })),
  };
}
