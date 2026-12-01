"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Building2, Check, ChevronsUpDown, Eye, Search, X } from "lucide-react";
import { useAuth } from "@/lib/auth-context";

/**
 * Atlantis administrators only: which customer's portal they're looking at.
 *
 * The choice is stored on the server (staff_view_as) and every request -
 * and the database's own rules - follow it from then on, so the page does
 * a full reload with nothing cached from the account it came from.
 */

interface Option { id: string; name: string; domain: string; isHome: boolean; status: string }

export async function switchAccount(accountId: string | null): Promise<void> {
  const r = await fetch("/api/accounts/view-as", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId }),
  });
  if (!r.ok) {
    const b = await r.json().catch(() => ({}));
    window.alert(b.error ?? "Couldn't switch accounts.");
    return;
  }
  // Nothing the last account's pages cached may carry over.
  try { sessionStorage.clear(); } catch { /* private mode */ }
  window.location.assign("/");
}

export default function AccountSwitcher() {
  const { authUser } = useAuth();
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Option[] | null>(null);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  if (!authUser?.isStaffAdmin || !authUser.account) return null;
  const current = authUser.account;

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && !options) {
      fetch("/api/accounts", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : { accounts: [] }))
        .then((b) => setOptions(b.accounts ?? []))
        .catch(() => setOptions([]));
    }
  }

  const list = (options ?? []).filter((o) => !q.trim() || o.name.toLowerCase().includes(q.trim().toLowerCase()) || o.domain.includes(q.trim()));

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={toggle}
        className={`btn btn-secondary max-w-56 ${
          authUser.viewingAs ? "border-ink-amber/40 bg-tint-amber text-ink-amber hover:bg-tint-amber hover:border-ink-amber/60" : ""
        }`}
        aria-label="Switch account"
      >
        <Building2 />
        <span className="truncate">{current.isHome ? "Atlantis" : current.name}</span>
        <ChevronsUpDown className="w-3.5 h-3.5 shrink-0 opacity-60" />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-2 w-72 bg-surface border border-line rounded-xl shadow-lg z-50 overflow-hidden">
          <div className="p-2 border-b border-line">
            <label className="relative block">
              <Search className="w-3.5 h-3.5 text-fg-subtle absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find a customer"
                className="w-full text-sm bg-surface-2 border border-line rounded-lg pl-8 pr-2 h-8 text-fg placeholder:text-fg-subtle outline-none focus:border-brand transition-colors"
              />
            </label>
          </div>
          <ul className="max-h-72 overflow-y-auto p-1">
            {!options && <li className="px-2.5 py-3 text-xs text-fg-subtle">Loading…</li>}
            {options && list.length === 0 && <li className="px-2.5 py-3 text-xs text-fg-subtle">No accounts match.</li>}
            {list.map((o) => (
              <li key={o.id}>
                <button
                  onClick={() => { setOpen(false); if (o.id !== current.id) void switchAccount(o.isHome ? null : o.id); }}
                  className={`w-full text-left flex items-center gap-2.5 px-2.5 py-2 rounded-lg transition-colors ${o.id === current.id ? "bg-brand-tint" : "hover:bg-surface-3"}`}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm text-fg truncate">{o.isHome ? "Atlantis Utility (your own)" : o.name}</span>
                    <span className="block text-[11px] text-fg-subtle tabular-nums">
                      {o.domain}{o.status === "suspended" ? " · suspended" : ""}
                    </span>
                  </span>
                  {o.id === current.id && <Check className="w-4 h-4 text-brand shrink-0" />}
                </button>
              </li>
            ))}
          </ul>
          <div className="border-t border-line p-1">
            <Link href="/accounts" onClick={() => setOpen(false)} className="flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm text-fg-muted hover:bg-surface-3 hover:text-fg transition-colors">
              <Building2 className="w-4 h-4" /> Manage accounts
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}

/** Across the top while an Atlantis administrator is inside a customer's account. */
export function ViewingAsBanner() {
  const { authUser } = useAuth();
  if (!authUser?.viewingAs || !authUser.account) return null;
  return (
    <div className="relative z-20 shrink-0 flex items-center gap-2 px-3 md:px-6 py-2 bg-tint-amber text-ink-amber text-[13px] border-b border-line">
      <Eye className="w-4 h-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">
        Viewing <strong className="font-semibold">{authUser.account.name}</strong>&apos;s portal as they see it. Anything you send or change here happens on their account.
      </span>
      <button onClick={() => void switchAccount(null)} className="inline-flex items-center gap-1 font-semibold hover:underline shrink-0">
        <X className="w-3.5 h-3.5" /> Back to Atlantis
      </button>
    </div>
  );
}
