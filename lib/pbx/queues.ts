import "server-only";
import { parkSpots } from "@/lib/phone";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, ok, pbxWrite, readList, readOne, refused } from "./write";

/**
 * Call queues and ring groups (RingLogix "call queues", all of them: a ring
 * group is a queue that rings everyone), their agents, and park spots
 * (queues with the "Call Park" dispatch type).
 *
 * Verified on test queues 2026-12-02, then deleted:
 *  - POST /callqueues {synchronous, domain, callqueue, ...} on an existing
 *    user answers 200; DELETE /callqueues/{q} 202.
 *  - PUT /callqueues/{q} applies each field, but a body mixing the dispatch
 *    type and ring time with others once kept only some of them; sent one
 *    at a time they all took. So updateQueue re-sends any field that didn't
 *    stick, one by one.
 *  - Agents: POST /agents {callqueue-agent-id: "102@domain"} (a user) or
 *    "sip:102m@domain" (one device); PUT /agents/{id} for order
 *    (`callqueue-agent-dispatch-order-ordinal`, read back as
 *    `ordinal-order`), wrap-up and max calls; PATCH /agents/{id}/login and
 *    /logout flip availability between automatic (in) and manual (out).
 * A queue's overflow (no answer, full) is the queue user's own forwarding,
 * edited with the extension's Forwarding tab.
 */

export const STRATEGIES = ["Ring All", "Round-robin", "Tiered Round-robin", "Linear Cascade", "Linear Hunt"] as const;

export interface Queue {
  queue: string;
  name: string;
  strategy: string;
  ringSeconds: number;
  maxWaitMinutes: number;
  maxCallers: number;
  requireAgents: boolean;
  autoLogoutMissed: boolean;
  callbackHours: number;
  recording: string;
  waiting: number;
  agentsTotal: number;
  agentsIn: number;
  isPark: boolean;
}

export interface Agent {
  id: string;
  name: string;
  /** The extension it belongs to ("102"), and the device if it's one device ("102m"). */
  user: string;
  device: string;
  entry: string;
  loggedIn: boolean;
  /** RingLogix's own word for whether it can take a call now. */
  status: string;
  order: number;
  wrapUp: number;
  maxCalls: number;
  registered: boolean;
}

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const n = (v: unknown) => Number(v) || 0;

function toQueue(x: Raw): Queue {
  const type = s(x["callqueue-dispatch-type"]);
  return {
    queue: s(x.callqueue),
    name: s(x.description),
    strategy: type,
    ringSeconds: n(x["callqueue-agent-dispatch-timeout-seconds"]),
    maxWaitMinutes: n(x["callqueue-max-wait-timeout-minutes"]),
    maxCallers: n(x["callqueue-max-current-callers-to-accept-new-callers"]),
    requireAgents: x["callqueue-require-available-agents-to-accept-new-callers"] === "yes",
    autoLogoutMissed: x["callqueue-agent-auto-logout-after-missed"] === "yes",
    callbackHours: n(x["callqueue-max-callback-queueing-hours"]),
    recording: s(x["recording-configuration"]),
    waiting: n(x["active-queued-calls-total-current"]),
    agentsTotal: n(x["callqueue-count-agents-total"]),
    agentsIn: n(x.agent_loggedin_count ?? x["callqueue-count-agents-available"]),
    isPark: type === "Call Park" || type === "-" || /^park/i.test(s(x.description)),
  };
}

function toAgent(a: Raw): Agent {
  const id = s(a["callqueue-agent-id"]);
  const local = id.replace(/^sip:/, "").split("@")[0];
  const isDevice = id.startsWith("sip:") || a["callqueue-agent-entry-type"] === "device";
  return {
    id,
    name: s(a["name-full-name"]) || `${s(a["name-first-name"])} ${s(a["name-last-name"])}`.trim(),
    user: s(a["login-username"]).split("@")[0] || local.replace(/\D+$/, ""),
    device: isDevice ? local : "",
    entry: s(a["callqueue-agent-entry-type"]),
    loggedIn: a["callqueue-agent-availability-type"] !== "manual" && a["callqueue-agent-availability-type"] !== "disabled",
    status: s(a["callqueue-agent-availability-for-dispatch"]),
    order: n(a["ordinal-order"] ?? a["callqueue-agent-dispatch-order-ordinal"]),
    wrapUp: n(a["callqueue-agent-wrap-up-allowance-seconds"]),
    maxCalls: n(a["limits-max-active-calls-total"]) || 1,
    registered: a["callqueue-agent-has-registered-devices"] === "yes",
  };
}

const qPath = (domain: string, q: string) => `/domains/${enc(domain)}/callqueues/${enc(q)}`;
const aPath = (domain: string, q: string, id: string) => `${qPath(domain, q)}/agents/${enc(id)}`;

export async function listQueues(domain: string): Promise<Queue[]> {
  const rows = await readList("callqueue", `/domains/${enc(domain)}/callqueues`);
  return rows.map(toQueue).sort((a, b) => a.queue.localeCompare(b.queue, undefined, { numeric: true }));
}

export async function listAgents(domain: string, q: string): Promise<Agent[]> {
  const rows = await readList("agent", `${qPath(domain, q)}/agents`);
  return rows.map(toAgent).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

async function readQueueRaw(domain: string, q: string): Promise<Raw | null> {
  const x = await readOne("callqueue", qPath(domain, q));
  return x && s(x.callqueue) === q ? x : null;
}

export async function getQueue(domain: string, q: string): Promise<{ queue: Queue; agents: Agent[] }> {
  const [x, agents] = await Promise.all([readQueueRaw(domain, q), listAgents(domain, q)]);
  if (!x) throw new PbxError(`There's no queue ${q}.`, 404);
  return { queue: toQueue(x), agents };
}

export interface QueuePatch {
  name?: string;
  strategy?: string;
  ringSeconds?: number;
  maxWaitMinutes?: number;
  maxCallers?: number;
  requireAgents?: boolean;
  autoLogoutMissed?: boolean;
  callbackHours?: number;
}

function queueFields(p: QueuePatch): Raw {
  const f: Raw = {};
  const int = (v: unknown, lo: number, hi: number, what: string) => {
    const x = Math.round(Number(v));
    if (!(x >= lo && x <= hi)) throw new PbxError(`${what} is ${lo} to ${hi}.`);
    return x;
  };
  if (p.name !== undefined) f.description = s(p.name).replace(/[\r\n"]/g, " ").trim().slice(0, 40);
  if (p.strategy !== undefined) {
    if (!(STRATEGIES as readonly string[]).includes(p.strategy)) throw new PbxError("Pick how the queue rings.");
    f["callqueue-dispatch-type"] = p.strategy;
  }
  if (p.ringSeconds !== undefined) f["callqueue-agent-dispatch-timeout-seconds"] = int(p.ringSeconds, 5, 300, "Ring time per agent");
  if (p.maxWaitMinutes !== undefined) f["callqueue-max-wait-timeout-minutes"] = int(p.maxWaitMinutes, 0, 600, "Longest wait");
  if (p.maxCallers !== undefined) f["callqueue-max-current-callers-to-accept-new-callers"] = int(p.maxCallers, 0, 999, "Most callers waiting");
  if (p.requireAgents !== undefined) f["callqueue-require-available-agents-to-accept-new-callers"] = p.requireAgents ? "yes" : "no";
  if (p.autoLogoutMissed !== undefined) f["callqueue-agent-auto-logout-after-missed"] = p.autoLogoutMissed ? "yes" : "no";
  if (p.callbackHours !== undefined) f["callqueue-max-callback-queueing-hours"] = int(p.callbackHours, 0, 6, "Callback hours");
  return f;
}

const sameField = (a: unknown, b: unknown) => s(a) === s(b);

export async function updateQueue(ctx: SystemCtx, q: string, patch: QueuePatch): Promise<Queue> {
  const fields = queueFields(patch);
  if (!Object.keys(fields).length) throw new PbxError("Nothing to change.");
  const path = qPath(ctx.domain, q);
  const after = await pbxWrite(ctx, {
    resource: "callqueue",
    key: q,
    action: "update",
    summary: `Changed queue ${q}: ${Object.keys(patch).join(", ")}`,
    read: async () => {
      const x = await readQueueRaw(ctx.domain, q);
      if (!x) throw new PbxError(`There's no queue ${q}.`, 404);
      return x;
    },
    write: async () => {
      let res = await core("PUT", path, fields);
      if (!ok(res.status)) return res;
      // Whatever didn't stick goes again on its own.
      const now = await readQueueRaw(ctx.domain, q);
      for (const [k, v] of Object.entries(fields)) {
        if (now && !sameField(now[k], v)) res = await core("PUT", path, { [k]: v });
      }
      return res;
    },
    check: (x) => Object.entries(fields).every(([k, v]) => sameField(x[k], v)),
  });
  return toQueue(after);
}

/** A new queue or ring group on a new extension number; or, with park, a park spot. */
export async function createQueue(ctx: SystemCtx, input: { queue: string; name: string; strategy?: string; park?: boolean }): Promise<Queue> {
  const q = s(input.queue).trim();
  const name = s(input.name).replace(/[\r\n"]/g, " ").trim().slice(0, 40);
  if (!/^\d{3,4}$/.test(q)) throw new PbxError("A queue's number is 3 or 4 digits.");
  if (!name) throw new PbxError("Give it a name.");
  if (input.park && !/^71\d$/.test(q)) throw new PbxError("Park spots are 710 to 719 (the numbers the phone system's park rule answers).");
  const strategy = input.park ? "Call Park" : s(input.strategy || "Ring All");
  if (!input.park && !(STRATEGIES as readonly string[]).includes(strategy)) throw new PbxError("Pick how the queue rings.");
  if (await readOne("user", `/domains/${enc(ctx.domain)}/users/${enc(q)}`)) throw new PbxError(`Extension ${q} is already taken.`, 409);

  // A queue is an extension of its own first.
  const user = await core("POST", `/domains/${enc(ctx.domain)}/users`, {
    synchronous: "yes", user: q, "name-first-name": name, "name-last-name": input.park ? "Park" : "Queue",
    email: ctx.by, "user-scope": "Basic User", "voicemail-enabled": "no", "directory-name-visible-in-list-enabled": "no",
  });
  if (!ok(user.status)) refused("user", "create", user);
  try {
    const after = await pbxWrite(ctx, {
      resource: "callqueue",
      key: q,
      action: "create",
      summary: `Created ${input.park ? "park spot" : "queue"} ${q} (${name})`,
      read: () => readQueueRaw(ctx.domain, q),
      write: () => core("POST", `/domains/${enc(ctx.domain)}/callqueues`, { synchronous: "yes", domain: ctx.domain, callqueue: q, description: name, "callqueue-dispatch-type": strategy }),
      check: (x) => x !== null,
    });
    return toQueue(after as Raw);
  } catch (err) {
    await core("DELETE", `/domains/${enc(ctx.domain)}/users/${enc(q)}`).catch(() => null);
    throw err;
  }
}

/** Deletes a queue (or park spot) and the extension it lives on. */
export async function deleteQueue(ctx: SystemCtx, q: string): Promise<void> {
  const x = await readQueueRaw(ctx.domain, q);
  if (!x) throw new PbxError(`There's no queue ${q}.`, 404);
  await pbxWrite(ctx, {
    resource: "callqueue",
    key: q,
    action: "delete",
    summary: `Deleted ${toQueue(x).isPark ? "park spot" : "queue"} ${q} (${s(x.description)})`,
    read: () => readQueueRaw(ctx.domain, q),
    write: async () => {
      const res = await core("DELETE", qPath(ctx.domain, q));
      if (ok(res.status)) await core("DELETE", `/domains/${enc(ctx.domain)}/users/${enc(q)}`);
      return res;
    },
    check: (after) => after === null,
  });
}

function agentId(domain: string, who: { user?: string; device?: string }): string {
  if (who.device) {
    if (!/^[\w-]{2,20}$/.test(who.device)) throw new PbxError("That isn't a device name.");
    return `sip:${who.device}@${domain}`;
  }
  if (!/^\d{2,6}$/.test(s(who.user))) throw new PbxError("Pick an extension.");
  return `${who.user}@${domain}`;
}

const findAgent = async (domain: string, q: string, id: string) => (await listAgents(domain, q)).find((a) => a.id === id) ?? null;

export async function addAgent(ctx: SystemCtx, q: string, who: { user?: string; device?: string }): Promise<Agent> {
  const id = agentId(ctx.domain, who);
  const after = await pbxWrite(ctx, {
    resource: "agent",
    key: `${q}:${id}`,
    action: "create",
    summary: `Added ${who.device ?? who.user} to queue ${q}`,
    read: () => findAgent(ctx.domain, q, id),
    write: async () => {
      const res = await core("POST", `${qPath(ctx.domain, q)}/agents`, { "callqueue-agent-id": id });
      // "Agent exists in queue already" (409) also happens for a moment right
      // after the same agent was removed; it's done once they're listed.
      if (res.status === 409) {
        for (let i = 0; i < 4; i++) {
          if (await findAgent(ctx.domain, q, id)) return { status: 200, data: null };
          await new Promise((r) => setTimeout(r, 1000));
          const again = await core("POST", `${qPath(ctx.domain, q)}/agents`, { "callqueue-agent-id": id });
          if (again.status !== 409) return again;
        }
      }
      return res;
    },
    check: (x) => x !== null,
  });
  return after as Agent;
}

export async function updateAgent(ctx: SystemCtx, q: string, id: string, patch: { loggedIn?: boolean; order?: number; wrapUp?: number; maxCalls?: number }): Promise<Agent> {
  const path = aPath(ctx.domain, q, id);
  const fields: Raw = {};
  if (patch.order !== undefined) fields["callqueue-agent-dispatch-order-ordinal"] = Math.max(0, Math.min(999, Math.round(Number(patch.order))));
  if (patch.wrapUp !== undefined) fields["callqueue-agent-wrap-up-allowance-seconds"] = Math.max(0, Math.min(600, Math.round(Number(patch.wrapUp))));
  if (patch.maxCalls !== undefined) fields["limits-max-active-calls-total"] = Math.max(1, Math.min(10, Math.round(Number(patch.maxCalls))));
  const what = [patch.loggedIn !== undefined && (patch.loggedIn ? "logged in" : "logged out"), ...Object.keys(fields).map(() => "settings")].filter(Boolean);
  if (!what.length) throw new PbxError("Nothing to change.");
  const after = await pbxWrite(ctx, {
    resource: "agent",
    key: `${q}:${id}`,
    action: "update",
    summary: `${id.replace(/^sip:/, "").split("@")[0]} in queue ${q}: ${[...new Set(what)].join(", ")}`,
    read: async () => {
      const a = await findAgent(ctx.domain, q, id);
      if (!a) throw new PbxError("That agent isn't in the queue any more.", 404);
      return a;
    },
    write: async () => {
      let res = { status: 202, data: null as unknown };
      if (Object.keys(fields).length) res = await core("PUT", path, fields);
      if (ok(res.status) && patch.loggedIn !== undefined) res = await core("PATCH", `${path}/${patch.loggedIn ? "login" : "logout"}`);
      return res;
    },
    check: (a) =>
      (patch.loggedIn === undefined || a.loggedIn === patch.loggedIn) &&
      (patch.order === undefined || a.order === fields["callqueue-agent-dispatch-order-ordinal"]) &&
      (patch.wrapUp === undefined || a.wrapUp === fields["callqueue-agent-wrap-up-allowance-seconds"]),
  });
  return after;
}

export async function removeAgent(ctx: SystemCtx, q: string, id: string): Promise<void> {
  await pbxWrite(ctx, {
    resource: "agent",
    key: `${q}:${id}`,
    action: "delete",
    summary: `Removed ${id.replace(/^sip:/, "").split("@")[0]} from queue ${q}`,
    read: () => findAgent(ctx.domain, q, id),
    write: () => core("DELETE", aPath(ctx.domain, q, id)),
    check: (a) => a === null,
  });
}

/** Park spots with who's parked in them, for the Park & paging section. */
export async function listPark(domain: string) {
  return parkSpots(domain);
}
