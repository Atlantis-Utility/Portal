"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { PhoneCall } from "lucide-react";
import Select from "@/components/ui/Select";
import { useAuth } from "@/lib/auth-context";
import { PbxProvider, usePbx } from "@/components/pbx/PbxProvider";
import { PBX_GROUPS, PBX_SECTIONS, sectionFor } from "@/components/pbx/sections";

/**
 * The Phone system area (Atlantis administrators only): everything about a
 * customer's phone system, managed from here. The customer is picked once
 * at the top; a rail on the left moves between sections (a dropdown on
 * smaller screens), and each section works on that customer's system.
 */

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
  const router = useRouter();
  const { accounts, accountId, account, setAccount, error, query } = usePbx();
  const active = sectionFor(pathname);
  const link = (href: string) => `${href}${query ? `?${query}` : ""}`;

  return (
    <div>
      {/* Whose phone system this is, and the customer picker */}
      <header className="card px-5 py-4 flex flex-wrap items-center gap-x-6 gap-y-3">
        <div className="flex items-center gap-3.5 min-w-0 flex-1">
          <span className="w-11 h-11 rounded-2xl bg-brand text-white flex items-center justify-center shrink-0 shadow-[0_6px_16px_-6px_rgb(223_55_0/0.55)]">
            <PhoneCall className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-[24px] leading-8 font-bold tracking-[-0.015em] text-fg">Phone system</h1>
            <p className="text-[13px] text-fg-muted flex items-center gap-2 flex-wrap">
              {account ? (
                <>
                  <span className="font-medium text-fg truncate">{account.name}</span>
                  <span className="text-fg-subtle">·</span>
                  <span className="tabular-nums">Domain {account.domain}</span>
                  <span className="inline-flex items-center gap-1.5 h-5 px-2 rounded-full bg-tint-green text-ink-green text-[11.5px] font-semibold" data-tip="Changes made here apply to this phone system straight away">
                    <span className="w-1.5 h-1.5 rounded-full bg-ink-green" /> Live
                  </span>
                </>
              ) : (
                <span>Loading customers…</span>
              )}
            </p>
          </div>
        </div>
        <label className="w-full sm:w-80 shrink-0">
          <span className="block text-[11px] font-semibold uppercase tracking-wide text-fg-subtle mb-1">Customer</span>
          <Select
            searchable
            value={accountId}
            onChange={setAccount}
            options={accounts.map((a) => ({ value: a.id, label: a.name }))}
            placeholder="Loading customers…"
            disabled={!accounts.length}
          />
        </label>
      </header>

      <div className="mt-6 xl:grid xl:grid-cols-[13.5rem_minmax(0,1fr)] xl:gap-7 items-start">
        {/* Sections: a grouped rail on wide screens */}
        <nav aria-label="Phone system sections" className="hidden xl:block sticky top-4">
          {PBX_GROUPS.map((g, gi) => (
            <div key={g.label} className={gi ? "mt-5" : ""}>
              <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-subtle">{g.label}</p>
              <ul className="space-y-0.5">
                {g.items.map((s) => {
                  const on = active?.href === s.href;
                  const Icon = s.icon;
                  return (
                    <li key={s.href}>
                      <Link
                        href={link(s.href)}
                        aria-current={on ? "page" : undefined}
                        className={`group flex items-center gap-2.5 h-9 px-3 rounded-xl text-[13.5px] transition-colors ${
                          on ? "bg-brand-tint text-brand-strong font-semibold" : "text-fg-muted hover:bg-surface-2 hover:text-fg font-medium"
                        }`}
                      >
                        <Icon className={`w-4 h-4 shrink-0 ${on ? "" : "text-fg-subtle group-hover:text-fg-muted"}`} />
                        <span className="truncate">{s.label}</span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* …and a dropdown on smaller screens */}
        <div className="xl:hidden mb-5">
          <Select
            value={active?.href ?? "/phone-system"}
            onChange={(href) => router.push(link(href))}
            options={PBX_SECTIONS.map((s) => ({ value: s.href, label: s.label }))}
          />
        </div>

        <div className="min-w-0">
          {error && <p className="mb-4 text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
          {accountId ? children : <div className="card p-10 text-center text-sm text-fg-subtle">Loading…</div>}
        </div>
      </div>
    </div>
  );
}
