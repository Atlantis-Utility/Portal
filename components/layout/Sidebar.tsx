"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { X, Sun, Moon } from "lucide-react";
import { NAV_PAGES } from "@/lib/nav-pages";
import { areaFor } from "@/lib/areas";
import { useTheme } from "@/lib/theme-context";
import { isDesktopApp } from "@/lib/desktop-app";
import { isNativeApp } from "@/lib/native-app";

interface NavItem {
  label: string;
  href: string;
}

interface SidebarProps {
  collapsed: boolean;
  mobileOpen?: boolean;
  onMobileClose?: () => void;
  allowedHrefs?: string[]; // undefined = admin, show all
  /** Unread texts, shown on Messages. */
  unreadMessages?: number;
  /** Whose portal this is: the customer's name, or Atlantis's own. */
  accountName: string;
}

// Built from NAV_PAGES rather than kept as its own list, so a page can't be
// in the access list and missing here (or the other way round). Settings
// lives in the footer, so it is left out of the sections.
const navSections: { label: string; items: NavItem[] }[] = [];
for (const page of NAV_PAGES) {
  if (page.href === "/settings") continue;
  let section = navSections.find((s) => s.label === page.section);
  if (!section) navSections.push((section = { label: page.section, items: [] }));
  section.items.push({ label: page.label, href: page.href });
}

const noSubscribe = () => () => {};

/** "Atlantis Utility" -> "AU", for the collapsed rail. */
function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "·";
}

/** The floating label a collapsed rail shows on hover. */
function RailTip({ children }: { children: React.ReactNode }) {
  return (
    <span className="pointer-events-none absolute left-full ml-3 px-2 py-1.5 bg-[#111] text-white text-xs font-medium rounded-md opacity-0 group-hover:opacity-100 transition-opacity whitespace-nowrap z-50 shadow-lg">
      {children}
    </span>
  );
}

function NavLink({
  href, label, active, collapsed, onClick, badge = 0,
}: { href: string; label: string; active: boolean; collapsed: boolean; onClick?: () => void; badge?: number }) {
  const Icon = areaFor(href).icon;
  return (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`group relative flex items-center rounded-[10px] transition-colors ${
        collapsed ? "w-9 h-9 mx-auto justify-center" : "gap-2.5 h-9 px-2.5 w-full"
      } ${active ? "bg-brand-tint text-brand-strong font-bold" : "text-fg/75 hover:bg-fill hover:text-fg"}`}
    >
      <Icon className={`w-[17px] h-[17px] shrink-0 ${active ? "text-brand-strong" : "text-fg-muted group-hover:text-fg"}`} strokeWidth={active ? 2.1 : 1.8} />
      {!collapsed && <span className="font-display text-[14px] font-semibold tracking-[-0.005em] whitespace-nowrap flex-1 truncate">{label}</span>}
      {!collapsed && badge > 0 && (
        <span className="min-w-5 h-5 px-1.5 rounded-full bg-brand text-white text-[10.5px] font-bold flex items-center justify-center tabular-nums">
          {badge > 99 ? "99+" : badge}
        </span>
      )}
      {collapsed && badge > 0 && <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-brand ring-2 ring-surface" />}
      {collapsed && <RailTip>{badge > 0 ? `${label} · ${badge} unread` : label}</RailTip>}
    </Link>
  );
}

export default function Sidebar({
  collapsed, mobileOpen = false, onMobileClose, allowedHrefs, unreadMessages = 0, accountName,
}: SidebarProps) {
  const pathname = usePathname();
  const { isDark, toggleTheme } = useTheme();
  // Inside the desktop or phone app, "Get the app" has nothing to offer.
  const inApp = useSyncExternalStore(noSubscribe, () => isDesktopApp() || isNativeApp(), () => false);

  function isActive(href: string) {
    if (href === "/") return pathname === "/";
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  const visibleSections = navSections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !allowedHrefs || allowedHrefs.includes(item.href)),
    }))
    .filter((section) => section.items.length > 0);

  return (
    <div
      className={[
        "safe-y fixed top-0 left-0 h-full z-40 w-64 transition-[width,transform] duration-200 ease-in-out",
        collapsed ? "md:w-16" : "md:w-60",
        "md:translate-x-0",
        mobileOpen ? "translate-x-0" : "-translate-x-full",
      ].join(" ")}
    >
      <aside className="h-full w-full bg-surface border-r border-line flex flex-col overflow-hidden">
        {/* Whose portal this is */}
        <div className={`relative h-16 flex items-center shrink-0 border-b border-line ${collapsed ? "justify-center" : "px-5"}`}>
          <Link href="/" onClick={onMobileClose} className="flex items-center min-w-0" data-tip={collapsed ? accountName : undefined}>
            {collapsed ? (
              <span className="font-display text-[15px] font-bold text-fg">{initialsOf(accountName)}</span>
            ) : (
              <span className="min-w-0">
                <span className="block font-display text-[17px] font-bold text-fg truncate leading-tight">{accountName}</span>
                <span className="block text-[12px] text-fg-subtle truncate leading-tight mt-0.5">Portal</span>
              </span>
            )}
          </Link>
          {!collapsed && (
            <button
              onClick={onMobileClose}
              className="md:hidden absolute right-3 top-1/2 -translate-y-1/2 btn btn-ghost btn-sm btn-icon"
              aria-label="Close navigation"
            >
              <X />
            </button>
          )}
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto overflow-x-hidden px-3 py-4 space-y-5">
          {visibleSections.map((section, i) => (
            <div key={section.label || i}>
              {!collapsed ? (
                section.label !== "Overview" && (
                  <p className="text-[11.5px] font-bold text-fg-subtle px-2.5 mb-1.5">{section.label}</p>
                )
              ) : (
                i > 0 && <div className="h-px bg-line mx-2 mb-3" />
              )}
              <ul className="space-y-0.5">
                {section.items.map((item) => (
                  <li key={item.href}>
                    <NavLink
                      href={item.href}
                      label={item.label}
                      active={isActive(item.href)}
                      collapsed={collapsed}
                      onClick={onMobileClose}
                      badge={item.href === "/messages" ? unreadMessages : 0}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        {/* Footer: settings and the theme */}
        <div className="border-t border-line px-3 py-3 space-y-0.5 shrink-0">
          {!inApp && <NavLink href="/download" label="Get the app" active={isActive("/download")} collapsed={collapsed} onClick={onMobileClose} />}
          <NavLink href="/settings" label="Settings" active={isActive("/settings")} collapsed={collapsed} onClick={onMobileClose} />
          <button
            onClick={toggleTheme}
            className={`group relative flex items-center rounded-[10px] transition-colors text-fg/75 hover:bg-fill hover:text-fg ${
              collapsed ? "w-9 h-9 mx-auto justify-center" : "gap-2.5 h-9 px-2.5 w-full"
            }`}
          >
            {isDark
              ? <Sun className="w-[17px] h-[17px] shrink-0 text-fg-muted group-hover:text-fg" strokeWidth={1.8} />
              : <Moon className="w-[17px] h-[17px] shrink-0 text-fg-muted group-hover:text-fg" strokeWidth={1.8} />}
            {!collapsed && <span className="text-[14px]">{isDark ? "Light mode" : "Dark mode"}</span>}
            {collapsed && <RailTip>{isDark ? "Light mode" : "Dark mode"}</RailTip>}
          </button>
        </div>
      </aside>
    </div>
  );
}
