"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutGrid, Users, Phone, ScrollText, Hash, CalendarClock, Network, ListOrdered, ParkingSquare,
  Music, MessageSquareText, Settings2, AlertTriangle,
} from "lucide-react";
import Select from "@/components/ui/Select";
import { useAuth } from "@/lib/auth-context";
import { PbxProvider, usePbx } from "@/components/pbx/PbxProvider";

/**
 * The Phone system area (Atlantis administrators only): everything about a
 * customer's RingLogix setup, managed from here. The customer is picked
 * once at the top; each section works on that phone system.
 */

const SECTIONS: Array<{ href: string; label: string; icon: React.ElementType; soon?: boolean }> = [
  { href: "/phone-system", label: "Overview", icon: LayoutGrid },
  { href: "/phone-system/users", label: "Users", icon: Users },
  { href: "/phone-system/phones", label: "Phones", icon: Phone },
  { href: "/phone-system/numbers", label: "Numbers", icon: Hash, soon: true },
  { href: "/phone-system/schedules", label: "Schedules", icon: CalendarClock, soon: true },
  { href: "/phone-system/attendants", label: "Auto attendants", icon: Network, soon: true },
  { href: "/phone-system/queues", label: "Queues & ring groups", icon: ListOrdered, soon: true },
  { href: "/phone-system/park", label: "Park & paging", icon: ParkingSquare, soon: true },
  { href: "/phone-system/audio", label: "Greetings & hold music", icon: Music, soon: true },
  { href: "/phone-system/texting", label: "Texting", icon: MessageSquareText, soon: true },
  { href: "/phone-system/settings", label: "Settings", icon: Settings2, soon: true },
  { href: "/phone-system/changes", label: "Change log", icon: ScrollText },
];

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
  const active = SECTIONS.filter((s) => pathname === s.href || pathname.startsWith(`${s.href}/`)).sort((a, b) => b.href.length - a.href.length)[0];

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 mb-4">
        <div className="min-w-0">
          <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em] text-fg">Phone system</h1>
          <p className="text-sm text-fg-muted mt-1 max-w-2xl">Everything about a customer&apos;s RingLogix setup, in one place.</p>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <span className="text-[13px] text-fg-muted whitespace-nowrap">Customer</span>
          <Select
            className="w-full sm:w-80"
            searchable
            value={accountId}
            onChange={setAccount}
            options={accounts.map((a) => ({ value: a.id, label: a.isHome ? `${a.name} (us)` : a.name }))}
            placeholder="Loading…"
            disabled={!accounts.length}
          />
        </div>
      </div>

      {error && <p className="mb-4 text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      {account && (
        <div className={`mb-5 flex items-center gap-2.5 rounded-[12px] px-4 py-2.5 text-[13px] ${account.isHome ? "bg-tint-blue text-ink-blue" : "bg-tint-amber text-ink-amber"}`}>
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="min-w-0">
            Working on <span className="font-semibold">{account.name}</span>&apos;s live phone system (domain {account.domain}). Changes apply straight away and are kept in the change log.
          </span>
        </div>
      )}

      <div className="grid gap-5 grid-cols-1 lg:grid-cols-[14rem_minmax(0,1fr)] items-start">
        {/* Sections: a rail on desktop, a scroller on phones. */}
        <nav aria-label="Phone system sections" className="min-w-0 lg:sticky lg:top-4">
          <ul className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible -mx-1 px-1 pb-1 lg:pb-0">
            {SECTIONS.map((s) => {
              const on = active?.href === s.href;
              const Icon = s.icon;
              if (s.soon) {
                return (
                  <li key={s.href} className="shrink-0">
                    <span className="flex items-center gap-2.5 h-9 px-3 rounded-[10px] text-[13px] text-fg-subtle cursor-default" title="Coming next">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="whitespace-nowrap">{s.label}</span>
                      <span className="ml-auto badge badge-neutral text-[10px] hidden lg:inline-flex">Next</span>
                    </span>
                  </li>
                );
              }
              return (
                <li key={s.href} className="shrink-0">
                  <Link
                    href={`${s.href}${query ? `?${query}` : ""}`}
                    aria-current={on ? "page" : undefined}
                    className={`flex items-center gap-2.5 h-9 px-3 rounded-[10px] text-[13px] font-medium transition-colors ${
                      on ? "bg-surface text-fg shadow-sm ring-1 ring-line" : "text-fg-muted hover:bg-fill hover:text-fg"
                    }`}
                  >
                    <Icon className={`w-4 h-4 shrink-0 ${on ? "text-brand" : ""}`} />
                    <span className="whitespace-nowrap">{s.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="min-w-0">{accountId ? children : <div className="card p-10 text-center text-sm text-fg-subtle">Loading…</div>}</div>
      </div>
    </div>
  );
}
