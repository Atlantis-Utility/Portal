"use client";

import { useSyncExternalStore } from "react";
import { subscribeEmployees } from "@/lib/db/employees";
import type { Employee } from "@/lib/mock-data";

/**
 * The account's people, read once for the whole page and kept live, so the
 * many small avatars on a board don't each open their own read. Looked up
 * by email or by name (tasks store assignees by name).
 */

interface Team {
  list: Employee[];
  byEmail: Map<string, Employee>;
  byName: Map<string, Employee>;
}

const EMPTY: Team = { list: [], byEmail: new Map(), byName: new Map() };
let team: Team = EMPTY;
const listeners = new Set<() => void>();
let stop: (() => void) | null = null;

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  stop ??= subscribeEmployees((list) => {
    team = {
      list,
      byEmail: new Map(list.map((e) => [(e.email ?? "").trim().toLowerCase(), e])),
      byName: new Map(list.map((e) => [(e.name ?? "").trim().toLowerCase(), e])),
    };
    listeners.forEach((l) => l());
  });
  return () => {
    listeners.delete(onChange);
    if (!listeners.size && stop) { stop(); stop = null; }
  };
}

export function useTeam(): Team {
  return useSyncExternalStore(subscribe, () => team, () => EMPTY);
}

/** Someone on the team by email or name, if they're there. */
export function findPerson(t: Team, who: { email?: string | null; name?: string | null }): Employee | undefined {
  const email = (who.email ?? "").trim().toLowerCase();
  if (email && t.byEmail.has(email)) return t.byEmail.get(email);
  const name = (who.name ?? "").trim().toLowerCase();
  return name ? t.byName.get(name) : undefined;
}
