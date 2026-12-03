"use client";

import { useMemo } from "react";
import { usePbxData } from "./PbxProvider";

/** Every extension's name and kind, for saying "Ext 108 · Ketan" instead of "108". */
export interface Ext { user: string; name: string; kind: "person" | "queue" | "attendant" | "system" }

export function useExtensions() {
  const { data } = usePbxData<{ users: Ext[] }>("/api/pbx/users");
  return useMemo(() => {
    const list = data?.users ?? [];
    const byUser = new Map(list.map((u) => [u.user, u]));
    const label = (user: string) => {
      const u = byUser.get(user);
      if (!u) return user ? `Extension ${user}` : "Nowhere";
      const what = u.kind === "queue" ? "Queue" : u.kind === "attendant" ? "Menu" : u.kind === "system" ? "Route" : "Ext";
      return `${what} ${u.user}${u.name ? ` · ${u.name}` : ""}`;
    };
    return { list, byUser, label, loaded: Boolean(data) };
  }, [data]);
}
