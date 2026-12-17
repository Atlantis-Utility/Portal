"use client";

import { useEffect, useSyncExternalStore } from "react";
import { DEFAULT_TAGS, drawTag, type MessageTag, type StoredTag } from "@/lib/message-tags";

/**
 * The account's tags (lib/message-tags.ts), read once and shared by every
 * component on the page, so renaming a tag in "Manage tags" changes it in
 * the list, the details panel and Tasks at the same moment.
 */

interface TagState {
  tags: MessageTag[];
  byKey: Record<string, MessageTag>;
  /** Read from the server (until then, the built-in six are shown). */
  loaded: boolean;
}

const build = (list: StoredTag[], loaded: boolean): TagState => {
  const tags = list.map(drawTag);
  return { tags, byKey: Object.fromEntries(tags.map((t) => [t.key, t])), loaded };
};

let state: TagState = build(DEFAULT_TAGS, false);
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(list: StoredTag[]) {
  state = build(list, true);
  listeners.forEach((l) => l());
}

export function reloadMessageTags(): Promise<void> {
  inflight ??= fetch("/api/message-tags", { cache: "no-store" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { tags?: StoredTag[] } | null) => { if (d?.tags) set(d.tags); })
    .catch(() => {})
    .finally(() => { inflight = null; });
  return inflight;
}

/** Saves the whole list. Throws the server's message when it refuses. */
export async function saveMessageTags(list: StoredTag[]): Promise<void> {
  const res = await fetch("/api/message-tags", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tags: list.map(({ key, label, color }) => ({ key, label, color })) }),
  });
  const data = (await res.json().catch(() => ({}))) as { tags?: StoredTag[]; error?: string };
  if (!res.ok || !data.tags) throw new Error(data.error || "Couldn't save the tags.");
  set(data.tags);
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

const serverState = build(DEFAULT_TAGS, false);

export function useMessageTags() {
  const s = useSyncExternalStore(subscribe, () => state, () => serverState);
  useEffect(() => {
    if (!state.loaded) void reloadMessageTags();
  }, []);
  return {
    ...s,
    /** Only tags the account still has, in its order. */
    known: (keys: string[] | undefined): MessageTag[] => (keys?.length ? s.tags.filter((t) => keys.includes(t.key)) : []),
  };
}
