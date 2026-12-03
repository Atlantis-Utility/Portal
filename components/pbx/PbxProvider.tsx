"use client";

import { createContext, useContext, useEffect, useState } from "react";

/**
 * Which customer's phone system the Phone system area is working on.
 *
 * Picked once in the area's header and shared by every section. Starts
 * from ?account= (so a link can open a customer straight away), then the
 * last one picked in this browser, then Atlantis.
 */

export interface PbxAccount { id: string; name: string; isHome: boolean; domain: string }

interface PbxState {
  /** The account being worked on ("" until the list loads). */
  accountId: string;
  account: PbxAccount | null;
  accounts: PbxAccount[];
  setAccount: (id: string) => void;
  error: string;
  /** "account=<id>" for API calls. */
  query: string;
}

const Ctx = createContext<PbxState | null>(null);
const KEY = "pbx-account";

function initialAccount(): string {
  try {
    const q = new URLSearchParams(window.location.search).get("account");
    if (q) return q;
  } catch { /* not in a browser */ }
  try { return localStorage.getItem(KEY) ?? ""; } catch { return ""; }
}

export function PbxProvider({ children }: { children: React.ReactNode }) {
  const [chosen, setChosen] = useState(initialAccount);
  const [accounts, setAccounts] = useState<PbxAccount[]>([]);
  const [home, setHome] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    fetch("/api/pbx/accounts", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!live) return;
        if (!r.ok) { setError(b.error ?? "Couldn't load the phone systems."); return; }
        setAccounts(b.accounts ?? []);
        setHome(String(b.home ?? ""));
      })
      .catch(() => { if (live) setError("Couldn't load the phone systems."); });
    return () => { live = false; };
  }, []);

  const accountId = accounts.length ? (accounts.some((a) => a.id === chosen) ? chosen : home) : "";
  const account = accounts.find((a) => a.id === accountId) ?? null;

  function setAccount(id: string) {
    setChosen(id);
    try { localStorage.setItem(KEY, id); } catch { /* fine */ }
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("account", id);
      window.history.replaceState(null, "", url.toString());
    } catch { /* fine */ }
  }

  return (
    <Ctx.Provider value={{ accountId, account, accounts, setAccount, error, query: accountId ? `account=${encodeURIComponent(accountId)}` : "" }}>
      {children}
    </Ctx.Provider>
  );
}

export function usePbx(): PbxState {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePbx outside the Phone system area");
  return v;
}

/** The same, or null outside the Phone system area (for pages used both inside and out). */
export function useOptionalPbx(): PbxState | null {
  return useContext(Ctx);
}

/**
 * Loads one API path for the current account, and reloads it on demand or
 * when the account changes. `data` is null while loading.
 */
export function usePbxData<T>(path: string | null): { data: T | null; error: string; reload: () => void } {
  const { query } = usePbx();
  const [state, setState] = useState<{ key: string; data: T | null; error: string }>({ key: "", data: null, error: "" });
  const [version, setVersion] = useState(0);
  const key = path && query ? `${path}${path.includes("?") ? "&" : "?"}${query}` : "";

  useEffect(() => {
    if (!key) return;
    let live = true;
    fetch(key, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (!live) return;
        setState(r.ok ? { key, data: b as T, error: "" } : { key, data: null, error: b.error ?? "Couldn't load this." });
      })
      .catch(() => { if (live) setState({ key, data: null, error: "Couldn't load this." }); });
    return () => { live = false; };
  }, [key, version]);

  // Data for a different account (or path) isn't shown while the new one loads.
  const fresh = state.key === key;
  return { data: fresh ? state.data : null, error: fresh ? state.error : "", reload: () => setVersion((v) => v + 1) };
}

/** Sends a change for the current account; resolves to the JSON body, or throws its error message. */
export async function pbxSend<T = unknown>(query: string, path: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body?: unknown): Promise<T> {
  const r = await fetch(`${path}${path.includes("?") ? "&" : "?"}${query}`, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? "That didn't work.");
  return b as T;
}
