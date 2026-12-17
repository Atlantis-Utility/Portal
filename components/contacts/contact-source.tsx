"use client";

import { useCallback, useEffect, useState } from "react";
import { avatarIdFor } from "@/lib/avatars";

/** Where a contact came from, for the list and the contact panel. */
export interface SourceInfo {
  kind: "google" | "portal" | "phone";
  label: string;
  /** The longer line: who added it, or which account it syncs from. */
  detail: string;
}

type Meta = Record<string, { avatar?: string; source?: string; by?: string; at?: string | null }>;
type Google = Array<{ book: string; first: string; last: string; account: string }>;

export const contactKeyOf = (c: { user?: string; contact_id?: string }) =>
  c.contact_id ? `${!c.user || c.user === "*" ? "*" : c.user}:${c.contact_id}` : "";

export const SOURCE_BADGE: Record<SourceInfo["kind"], string> = {
  google: "bg-tint-blue text-ink-blue",
  portal: "bg-brand-tint text-brand-strong",
  phone: "bg-surface-3 text-fg-muted",
};

/**
 * Avatars and sources for every contact (/api/contacts/meta), with helpers
 * to read one contact's and to change an avatar (shown at once, saved
 * behind it).
 */
export function useContactMeta() {
  const [meta, setMeta] = useState<Meta>({});
  const [google, setGoogle] = useState<Google>([]);
  const [setup, setSetup] = useState("");

  const reload = useCallback(() => {
    fetch("/api/contacts/meta", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (!b) return;
        setMeta(b.meta ?? {});
        setGoogle(b.google ?? []);
        setSetup(b.setup ?? "");
      })
      .catch(() => {});
  }, []);
  useEffect(() => { reload(); }, [reload]);

  const norm = (s?: string) => (s ?? "").trim().toLowerCase();

  const sourceOf = useCallback((c: { user?: string; contact_id?: string; first_name?: string; last_name?: string }): SourceInfo => {
    const g = google.find((x) => x.book === c.user && norm(x.first) === norm(c.first_name) && norm(x.last) === norm(c.last_name));
    if (g) return { kind: "google", label: "Google", detail: g.account ? `Synced from Google (${g.account})` : "Synced from Google" };
    const m = meta[contactKeyOf(c)];
    if (m?.source === "portal") {
      const when = m.at ? new Date(m.at).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "";
      return { kind: "portal", label: "Portal", detail: `Added in the portal${m.by ? ` by ${m.by}` : ""}${when ? ` on ${when}` : ""}` };
    }
    return { kind: "phone", label: "Phone system", detail: "Added on a desk phone, the mobile app or the phone system, or before the portal kept track" };
  }, [google, meta]);

  const avatarOf = useCallback((c: { user?: string; contact_id?: string; first_name?: string; last_name?: string; company?: string }) => {
    const key = contactKeyOf(c);
    return avatarIdFor({ avatar: meta[key]?.avatar, name: key || `${c.first_name} ${c.last_name} ${c.company}` });
  }, [meta]);

  const pickedAvatar = (c: { user?: string; contact_id?: string }) => meta[contactKeyOf(c)]?.avatar ?? "";

  /** Optimistic: shows the pick, saves it, and puts the old one back on failure. Returns an error message or "". */
  const setAvatar = useCallback(async (c: { user?: string; contact_id?: string }, avatar: string): Promise<string> => {
    const key = contactKeyOf(c);
    if (!key) return "This contact can't take an avatar.";
    const before = meta[key]?.avatar ?? "";
    setMeta((m) => ({ ...m, [key]: { ...m[key], avatar } }));
    const res = await fetch("/api/contacts/meta", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, avatar }),
    }).catch(() => null);
    if (res?.ok) return "";
    setMeta((m) => ({ ...m, [key]: { ...m[key], avatar: before } }));
    const b = await res?.json().catch(() => ({}));
    return (b as { error?: string })?.error ?? "Couldn't save the avatar.";
  }, [meta]);

  return { sourceOf, avatarOf, pickedAvatar, setAvatar, setup, reload };
}
