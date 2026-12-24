import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { core, pbxWrite, readList, readOne, refused, ok } from "./write";

/**
 * Schedules: RingLogix domain "time frames" (business hours, holidays, set
 * dates), which forwarding rules and auto attendants switch on.
 *
 * Verified 2026-12-02 with test time frames, then deleted: POST
 * /timeframes {synchronous: "yes", timeframe-type, ...} answers 200 with
 * the new one; PUT /timeframes/{id} replaces its hours; DELETE answers 202.
 * Weekly hours are one `timeframe-days-of-week-array` entry with
 * `timeframe-weekly-<day>-begin-time-1/-2` and `-end-time-1/-2` as "hhmm"
 * (empty = closed), plus recurrence fields copied as they are. Deleting a
 * time frame silently breaks every rule that uses it, so the UI warns.
 */

export const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
export type Day = (typeof DAYS)[number];
export interface Range { from: string; to: string }

export interface Schedule {
  id: string;
  name: string;
  type: "days-of-week" | "specific-dates" | "holiday" | "always" | "custom" | string;
  weekly: Record<Day, Range[]> | null;
  dates: Array<{ fromDate: string; fromTime: string; toDate: string; toTime: string }> | null;
  holidays: Array<{ name: string; date: string }> | null;
  /** Auto attendants that switch on this schedule. */
  usedBy: string[];
}

type Raw = Record<string, unknown>;
const enc = encodeURIComponent;
const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const hhmm = (t: string) => (/^\d{4}$/.test(t) ? `${t.slice(0, 2)}:${t.slice(2)}` : "");
const toHhmm = (t: string) => t.replace(":", "").slice(0, 4);
const ymd = (d: string) => (/^\d{8}$/.test(d) ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : d);
const READ_ONLY = ["timeframe-id", "domain", "ordinal-order", "timeframe-parent-id", "timeframe-expiry-datetime", "timeframe-next-observance-datetime", "timeframe-recurrence-rrule", "timeframe-is-v1"];

function weeklyOf(entry: Raw | undefined): Record<Day, Range[]> | null {
  if (!entry) return null;
  const out = {} as Record<Day, Range[]>;
  for (const day of DAYS) {
    out[day] = [1, 2]
      .map((i) => ({ from: hhmm(s(entry[`timeframe-weekly-${day}-begin-time-${i}`])), to: hhmm(s(entry[`timeframe-weekly-${day}-end-time-${i}`])) }))
      .filter((r) => r.from && r.to);
  }
  return out;
}

function toSchedule(x: Raw, usedBy: string[]): Schedule {
  const type = s(x["timeframe-type"]);
  const dow = Array.isArray(x["timeframe-days-of-week-array"]) ? (x["timeframe-days-of-week-array"] as Raw[]) : [];
  const dates = Array.isArray(x["timeframe-specific-dates-array"]) ? (x["timeframe-specific-dates-array"] as Raw[]) : [];
  const hol = Array.isArray(x["timeframe-holiday-array"]) ? (x["timeframe-holiday-array"] as Raw[]) : [];
  return {
    id: s(x["timeframe-id"]),
    name: s(x["timeframe-name"]),
    type,
    weekly: type === "days-of-week" ? weeklyOf(dow[0]) : null,
    dates: type === "specific-dates"
      ? dates.map((d) => ({ fromDate: ymd(s(d["timeframe-specific-dates-begin-date"])), fromTime: hhmm(s(d["timeframe-specific-dates-begin-time"])), toDate: ymd(s(d["timeframe-specific-dates-end-date"])), toTime: hhmm(s(d["timeframe-specific-dates-end-time"])) }))
      : null,
    holidays: type === "holiday" ? hol.map((h) => ({ name: s(h["timeframe-holiday-name"]), date: ymd(s(h["timeframe-holiday-begin-date"])) })) : null,
    usedBy,
  };
}

async function readRaw(domain: string): Promise<Raw[]> {
  return readList("timeframe", `/domains/${enc(domain)}/timeframes`);
}

export async function listSchedules(domain: string): Promise<Schedule[]> {
  const [rows, aas] = await Promise.all([readRaw(domain), readList("autoattendant", `/domains/${enc(domain)}/autoattendants`)]);
  return rows.map((x) => {
    const name = s(x["timeframe-name"]);
    const usedBy = aas.filter((a) => Array.isArray(a.timeframes) && (a.timeframes as unknown[]).map(String).includes(name)).map((a) => `${s(a.user)} ${s(a["attendant-name"])}`.trim());
    return toSchedule(x, usedBy);
  });
}

function validRange(r: Range, where: string): Range {
  if (!/^\d{2}:\d{2}$/.test(r.from) || !/^\d{2}:\d{2}$/.test(r.to)) throw new PbxError(`${where}: times are hh:mm.`);
  if (r.from >= r.to) throw new PbxError(`${where}: ${r.from} to ${r.to} ends before it starts.`);
  return r;
}

function weeklyEntry(weekly: Record<Day, Range[]>, template: Raw | undefined): Raw {
  const entry: Raw = {};
  for (const [k, v] of Object.entries(template ?? {})) if (!READ_ONLY.includes(k)) entry[k] = v;
  if (!template) {
    Object.assign(entry, {
      "timeframe-recurrence-type": "weekly", "timeframe-recurrence-begin-date": "", "timeframe-recurrence-custom-interval": "",
      "timeframe-recurrence-custom-interval-count": "", "timeframe-recurrence-custom-interval-option": "", "timeframe-recurrence-end-option": "never", "timeframe-recurrence-end-date": "",
    });
  }
  for (const day of DAYS) {
    const ranges = (weekly[day] ?? []).slice(0, 2).map((r, i) => validRange(r, `${day[0].toUpperCase()}${day.slice(1)} ${i + 1}`));
    if (ranges.length === 2 && ranges[1].from < ranges[0].to) throw new PbxError(`${day}: the two time ranges overlap.`);
    for (const i of [1, 2]) {
      const r = ranges[i - 1];
      entry[`timeframe-weekly-${day}-begin-time-${i}`] = r ? toHhmm(r.from) : "";
      entry[`timeframe-weekly-${day}-end-time-${i}`] = r ? toHhmm(r.to) : "";
    }
  }
  return entry;
}

/** Two lists of specific dates are the same, in any order. */
export function sameDates(a: Schedule["dates"], b: Schedule["dates"]): boolean {
  const key = (l: Schedule["dates"]) => JSON.stringify((l ?? []).map((d) => `${d.fromDate} ${d.fromTime}-${d.toDate} ${d.toTime}`).sort());
  return key(a) === key(b);
}

function datesArray(dates: NonNullable<Schedule["dates"]>): Raw[] {
  if (!dates.length) throw new PbxError("Add at least one date.");
  return dates.map((d, i) => {
    const from = d.fromDate.replace(/-/g, ""), to = (d.toDate || d.fromDate).replace(/-/g, "");
    if (!/^\d{8}$/.test(from) || !/^\d{8}$/.test(to)) throw new PbxError(`Date ${i + 1}: pick the dates.`);
    if (to < from) throw new PbxError(`Date ${i + 1}: ends before it starts.`);
    return {
      "timeframe-specific-dates-begin-date": from,
      "timeframe-specific-dates-begin-time": toHhmm(d.fromTime || "00:00"),
      "timeframe-specific-dates-end-date": to,
      "timeframe-specific-dates-end-time": toHhmm(d.toTime || "23:59"),
      "timeframe-recurrence-type": "doesNotRecur",
      "timeframe-recurrence-custom-interval": "", "timeframe-recurrence-custom-interval-count": "", "timeframe-recurrence-custom-interval-option": "",
      "timeframe-recurrence-end-option": "", "timeframe-recurrence-end-date": "",
    };
  });
}

const cleanName = (n: string) => s(n).replace(/[\r\n"]/g, " ").trim().slice(0, 60);
const sameWeek = (a: Schedule["weekly"], b: Schedule["weekly"]) => JSON.stringify(a) === JSON.stringify(b);

export async function createSchedule(ctx: SystemCtx, input: { name: string; type: "days-of-week" | "specific-dates"; weekly?: Record<Day, Range[]>; dates?: Schedule["dates"] }): Promise<Schedule> {
  const name = cleanName(input.name);
  if (!name) throw new PbxError("Give the timeframe a name.");
  const rows = await readRaw(ctx.domain);
  if (rows.some((r) => s(r["timeframe-name"]).toLowerCase() === name.toLowerCase())) throw new PbxError(`There's already a timeframe called ${name}.`, 409);
  const template = (rows.find((r) => r["timeframe-type"] === "days-of-week")?.["timeframe-days-of-week-array"] as Raw[] | undefined)?.[0];
  const body: Raw = { synchronous: "yes", "timeframe-name": name, "timeframe-type": input.type };
  if (input.type === "days-of-week") body["timeframe-days-of-week-array"] = [weeklyEntry(input.weekly ?? ({} as Record<Day, Range[]>), template)];
  else body["timeframe-specific-dates-array"] = datesArray(input.dates ?? []);
  const after = await pbxWrite(ctx, {
    resource: "timeframe",
    key: name,
    action: "create",
    summary: `Created the timeframe ${name}`,
    read: async () => (await readRaw(ctx.domain)).find((r) => s(r["timeframe-name"]) === name) ?? null,
    write: async () => {
      // A name just freed (deleted a moment ago) can still read as taken for a
      // few seconds; RingLogix answers 400 "already exists" meanwhile.
      let res = await core("POST", `/domains/${enc(ctx.domain)}/timeframes`, body);
      for (let i = 0; res.status === 400 && /already exists/i.test(String((res.data as { message?: string })?.message)) && i < 5; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        res = await core("POST", `/domains/${enc(ctx.domain)}/timeframes`, body);
      }
      return res;
    },
    check: (x) => x !== null,
  });
  return toSchedule(after as Raw, []);
}

/** Changes a schedule's days or dates. RingLogix refuses a new name (400 "The timeframe 'name' cannot be changed"). */
export async function updateSchedule(ctx: SystemCtx, id: string, input: { weekly?: Record<Day, Range[]>; dates?: Schedule["dates"] }): Promise<Schedule> {
  const path = `/domains/${enc(ctx.domain)}/timeframes/${enc(id)}`;
  const current = await readOne("timeframe", path);
  if (!current) throw new PbxError("That timeframe isn't there any more.", 404);
  const type = s(current["timeframe-type"]);
  const name = s(current["timeframe-name"]);
  const body: Raw = { "timeframe-name": name, "timeframe-type": type };
  let want: Schedule | null = null;
  if (type === "days-of-week") {
    const tpl = (current["timeframe-days-of-week-array"] as Raw[] | undefined)?.[0];
    const entry = weeklyEntry(input.weekly ?? weeklyOf(tpl) ?? ({} as Record<Day, Range[]>), tpl);
    body["timeframe-days-of-week-array"] = [entry];
    want = toSchedule({ ...current, "timeframe-days-of-week-array": [entry] }, []);
  } else if (type === "specific-dates") {
    body["timeframe-specific-dates-array"] = input.dates ? datesArray(input.dates) : current["timeframe-specific-dates-array"];
    if (input.dates) want = toSchedule({ ...current, "timeframe-specific-dates-array": body["timeframe-specific-dates-array"] }, []);
  } else if (input.weekly || input.dates) {
    throw new PbxError("Holiday timeframes are changed in the phone system for now.");
  }
  const after = await pbxWrite(ctx, {
    resource: "timeframe",
    key: id,
    action: "update",
    summary: `Changed the timeframe ${name}`,
    read: async () => (await readOne("timeframe", path)) ?? {},
    write: () => core("PUT", path, body),
    check: (x) => s(x["timeframe-name"]) === name && (!want || (sameWeek(toSchedule(x, []).weekly, want.weekly) && sameDates(toSchedule(x, []).dates, want.dates))),
  });
  return toSchedule(after, []);
}

export async function deleteSchedule(ctx: SystemCtx, id: string): Promise<void> {
  const path = `/domains/${enc(ctx.domain)}/timeframes/${enc(id)}`;
  const current = await readOne("timeframe", path);
  if (!current) throw new PbxError("That timeframe isn't there any more.", 404);
  if (current["timeframe-type"] === "always") throw new PbxError("The Always timeframe can't be deleted.", 409);
  await pbxWrite(ctx, {
    resource: "timeframe",
    key: id,
    action: "delete",
    summary: `Deleted the timeframe ${s(current["timeframe-name"])}`,
    read: async () => {
      const res = await core("GET", path);
      if (res.status === 404) return null;
      if (!ok(res.status)) refused("timeframe", "read", res);
      const x = (Array.isArray(res.data) ? res.data[0] : res.data) as Raw | null;
      return x && s(x["timeframe-id"]) === id ? x : null;
    },
    write: () => core("DELETE", path),
    check: (x) => x === null,
  });
}
