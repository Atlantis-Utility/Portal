"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutGrid, Users, Phone, ScrollText, Hash, CalendarClock, Network, ListOrdered, ParkingSquare,
  Music, MessageSquareText, Settings2,
} from "lucide-react";
import Select from "@/components/ui/Select";
import { useAuth } from "@/lib/auth-context";
import { PbxProvider, usePbx } from "@/components/pbx/PbxProvider";

/**
 * The Phone system area (Atlantis administrators only): everything about a
 * customer's RingLogix setup, managed from here. The customer is picked
 * once at the top; each section works on that phone system.
 */

const GROUPS: Array<{ label: string; items: Array<{ href: string; label: string; icon: React.ElementType }> }> = [
  { label: "", items: [{ href: "/phone-system", label: "Overview", icon: LayoutGrid }] },
  {
    label: "People & devices",
    items: [
      { href: "/phone-system/users", label: "Users", icon: Users },
      { href: "/phone-system/phones", label: "Phones", icon: Phone },
    ],
  },
  {
    label: "Call routing",
    items: [
      { href: "/phone-system/numbers", label: "Numbers", icon: Hash },
      { href: "/phone-system/timeframes", label: "Timeframes", icon: CalendarClock },
      { href: "/phone-system/attendants", label: "Menus", icon: Network },
      { href: "/phone-system/queues", label: "Queues", icon: ListOrdered },
      { href: "/phone-system/park", label: "Park", icon: ParkingSquare },
    ],
  },
  {
    label: "Media & texting",
    items: [
      { href: "/phone-system/audio", label: "Recordings", icon: Music },
      { href: "/phone-system/texting", label: "Texting", icon: MessageSquareText },
    ],
  },
  {
    label: "Administration",
    items: [
      { href: "/phone-system/settings", label: "Settings", icon: Settings2 },
      { href: "/phone-system/changes", label: "Change log", icon: ScrollText },
    ],
  },
];
const ALL = GROUPS.flatMap((g) => g.items);

export default function PhoneSystemLayout({ children }: { children: React.ReactNode }) {
  const { authUser } = useAuth();
  if (authUser && !authUser.isStaffAdmin) return null;
  return (
    <PbxProvider>
      <Shell>{children}</Shell>
    </PbxProvider>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { accounts, accountId, account, setAccount, error, query } = usePbx();
  const active = ALL.filter((s) => pathname === s.href || pathname.startsWith(`${s.href}/`)).sort((a, b) => b.href.length - a.href.length)[0];

  return (
    <div>
      {/* Title, whose system this is, and the customer picker */}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap">
            <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em] text-fg">Phone system</h1>
            {account && (
              <span className="inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-fill text-[12px] font-medium text-fg-muted" title="Changes made here apply to this phone system straight away">
                <span className={`w-1.5 h-1.5 rounded-full ${account.isHome ? "bg-brand" : "bg-switch-on"}`} />
                Live · domain {account.domain}
              </span>
            )}
          </div>
          <p className="text-sm text-fg-muted mt-1">Manage a customer&apos;s RingLogix setup. Changes apply straight away and are kept in the change log.</p>
        </div>
        <Select
          className="w-full sm:w-80"
          searchable
          value={accountId}
          onChange={setAccount}
          options={accounts.map((a) => ({ value: a.id, label: a.isHome ? `${a.name} (us)` : a.name }))}
          placeholder="Loading customers…"
          disabled={!accounts.length}
        />
      </div>

      {/* Sections: one row of tabs, grouped by small gaps */}
      <nav aria-label="Phone system sections" className="mt-5 mb-6 border-b border-line">
        <div className="flex items-end gap-0.5 overflow-x-auto -mb-px">
          {GROUPS.map((g, gi) => (
            <div key={g.label || "top"} className={`flex items-end gap-0.5 shrink-0 ${gi ? "ml-2 pl-2 border-l border-line-soft" : ""}`} title={g.label || undefined}>
              {g.items.map((s) => {
                const on = active?.href === s.href;
                return (
                  <Link
                    key={s.href}
                    href={`${s.href}${query ? `?${query}` : ""}`}
                    aria-current={on ? "page" : undefined}
                    className={`flex items-center h-10 px-3 text-[13.5px] whitespace-nowrap border-b-2 transition-colors ${
                      on ? "border-brand text-fg font-medium" : "border-transparent text-fg-muted hover:text-fg hover:border-line-strong"
                    }`}
                  >
                    {s.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
      </nav>

      {error && <p className="mb-4 text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      <div className="min-w-0">{accountId ? children : <div className="card p-10 text-center text-sm text-fg-subtle">Loading…</div>}</div>
    </div>
  );
}
