"use client";

import { useState, useEffect, useRef, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import Sidebar from "./Sidebar";
import GlobalSearch from "./GlobalSearch";
import { Menu, Bell, LogOut, User, ChevronDown, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { getUnreadCount } from "@/lib/notifications";
import { ALL_HREFS, expandAccess, hasPageAccess, NAV_PAGES, STAFF_ONLY_PAGES } from "@/lib/nav-pages";
import AccountSwitcher, { ViewingAsBanner } from "./AccountSwitcher";
import { areaFor } from "@/lib/areas";
import { useAuth } from "@/lib/auth-context";
import { getInitials } from "@/lib/utils";
import { useUnreadMessages, useUnreadPoller } from "@/lib/unread-messages";
import { PhoneProvider } from "@/components/phone/PhoneProvider";
import PhoneWidget from "@/components/phone/PhoneWidget";

// Notifications live in localStorage and announce themselves with an
// "app-notification" event, so the unread count is read as an external store.
function subscribeNotifications(onChange: () => void) {
  window.addEventListener("app-notification", onChange);
  return () => window.removeEventListener("app-notification", onChange);
}

export default function DashboardShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { authUser, logout } = useAuth();

  // AuthGuard renders a spinner until sign-in resolves, so this shell never
  // hydrates against server HTML and can read localStorage straight away.
  const [collapsed, setCollapsed]       = useState(() => {
    try { return localStorage.getItem("sidebar-collapsed") === "true"; } catch { return false; }
  });
  const [mobileOpen, setMobileOpen]     = useState(false);

  // Page-access permissions come live from auth-context (backed by a Supabase
  // realtime subscription on the employee row) — not a localStorage snapshot,
  // so changes an admin makes elsewhere take effect immediately.
  // The dashboard is everyone's (lib/nav-pages.ts), so it belongs in the
  // sidebar whatever the grant list says: without this, somebody granted
  // only Leads stood on the dashboard with no link to it in the nav.
  // Atlantis-only pages (Accounts) exist only for Atlantis administrators on
  // Atlantis's own account; an administrator's "every page" never includes
  // them anywhere else.
  const staffPages = Boolean(authUser?.isStaffAdmin && authUser.account?.isHome);
  const allowedHrefs = (authUser?.access ? [...new Set(["/", ...expandAccess(authUser.access)])] : ALL_HREFS)
    .filter((h) => staffPages || !STAFF_ONLY_PAGES.includes(h));
  const accountName = authUser?.account && !authUser.account.isHome ? authUser.account.name : "";
  // Whose portal this is, as the sidebar and breadcrumb name it.
  const workspaceName = accountName || authUser?.account?.name || "Atlantis Utility";

  // The bell used to go to the Logs feed unconditionally, which 404s for
  // anybody not granted Logs. The dashboard's own notification panel is the
  // fallback, since the dashboard is everyone's.
  const notificationsHref = hasPageAccess("/logs", authUser?.access) ? "/logs?filter=notifications" : "/";

  // The badge counts what this person is allowed to read, so it can't send
  // them to a feed where the thing it counted isn't shown — and it counts
  // nothing until the grants have resolved, rather than counting everything
  // for a moment.
  const access = authUser?.access;
  // The badge on Messages: polled while signed in and allowed to see it.
  useUnreadPoller(Boolean(authUser) && hasPageAccess("/messages", access));
  const unreadMessages = useUnreadMessages();
  const signedIn = Boolean(authUser);
  const unreadCount = useSyncExternalStore(
    subscribeNotifications,
    () => (signedIn ? getUnreadCount(access) : 0),
    () => 0,
  );

  const toggle = () => {
    setCollapsed((c) => {
      const next = !c;
      localStorage.setItem("sidebar-collapsed", String(next));
      return next;
    });
  };

  async function handleLogout() {
    await logout();
    router.replace("/login");
  }

  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const displayName = authUser?.displayName ?? "User";
  const userEmail   = authUser?.email ?? "";

  const area = areaFor(pathname);
  const pageLabel =
    NAV_PAGES.find((p) => p.href === area.href)?.label ??
    (area.href === "/account" ? "My profile" : "");
  const initials = getInitials(displayName);

  const bell = (
    <Link
      href={notificationsHref}
      className="relative btn btn-ghost btn-icon"
      aria-label="Notifications"
    >
      <Bell className="w-4 h-4" />
      {unreadCount > 0 && (
        <span className="absolute top-1 right-1 min-w-4 h-4 px-1 rounded-full bg-ink-rose text-white text-[9px] font-bold flex items-center justify-center leading-none ring-2 ring-surface">
          {unreadCount > 9 ? "9+" : unreadCount}
        </span>
      )}
    </Link>
  );

  return (
    // The phone sits above the pages, so a call survives moving between them.
    <PhoneProvider enabled={signedIn}>
    <div className="flex h-screen overflow-hidden bg-canvas">
      {mobileOpen && (
        <div className="fixed inset-0 bg-black/40 backdrop-blur-[2px] z-30 md:hidden" onClick={() => setMobileOpen(false)} />
      )}

      <Sidebar
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onMobileClose={() => setMobileOpen(false)}
        allowedHrefs={allowedHrefs}
        unreadMessages={unreadMessages}
        accountName={workspaceName}
      />

      <main
        className={`relative flex-1 flex flex-col min-h-0 overflow-hidden transition-[margin] duration-200 ease-in-out ${
          collapsed ? "md:ml-16" : "md:ml-60"
        }`}
      >
        {/* ── Top bar ── */}
        <header className="relative z-20 shrink-0 flex items-center gap-2 h-14 px-3 md:px-5 border-b border-line bg-surface/85 backdrop-blur-xl">
          {/* Left: navigation toggle, then search. */}
          <button
            onClick={() => setMobileOpen(true)}
            className="md:hidden btn btn-ghost btn-icon"
            aria-label="Open navigation"
          >
            <Menu />
          </button>
          <button
            onClick={toggle}
            className="hidden md:inline-flex btn btn-ghost btn-icon shrink-0"
            data-tip={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </button>
          {/* Where you are */}
          {pageLabel && (
            <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-1.5 min-w-0 text-[13px] pl-1">
              <span className="text-fg-subtle truncate">{workspaceName}</span>
              <span className="text-fg-faint">/</span>
              <span className="font-medium text-fg truncate">{pageLabel}</span>
            </nav>
          )}
          <div className="hidden md:block w-full max-w-xs ml-auto">
            <GlobalSearch allowedHrefs={allowedHrefs} />
          </div>

          {/* Right: notifications and you, pinned to the edge. */}
          <div className="ml-auto md:ml-2 flex items-center gap-1 shrink-0">
            <AccountSwitcher />
            {bell}
            <span className="hidden sm:block w-px h-5 bg-line mx-1.5" aria-hidden />
            <div className="relative" ref={profileRef}>
              <button
                onClick={() => setProfileOpen((o) => !o)}
                className="flex items-center gap-1.5 rounded-lg hover:bg-surface-3 p-1 pr-1.5 transition-colors"
                aria-label="Your account"
              >
                <span className="w-7 h-7 rounded-full bg-brand-tint text-brand flex items-center justify-center shrink-0 text-[11px] font-semibold">
                  {initials}
                </span>
                <ChevronDown className={`hidden sm:block w-3.5 h-3.5 text-fg-subtle transition-transform ${profileOpen ? "rotate-180" : ""}`} />
              </button>

              {profileOpen && (
                <div className="absolute right-0 top-full mt-2 w-64 bg-surface border border-line rounded-xl shadow-lg z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-line flex items-center gap-3">
                    <span className="w-9 h-9 rounded-full bg-brand-tint text-brand flex items-center justify-center shrink-0 text-xs font-semibold">
                      {initials}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-fg truncate">{displayName}</span>
                      <span className="block text-xs text-fg-subtle truncate">{userEmail}</span>
                    </span>
                  </div>
                  <div className="p-1">
                    <Link
                      href="/account"
                      onClick={() => setProfileOpen(false)}
                      className="flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-fg hover:bg-surface-3 transition-colors"
                    >
                      <User className="w-4 h-4 text-fg-muted" /> Your profile
                    </Link>
                    <button
                      onClick={() => { setProfileOpen(false); handleLogout(); }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm text-ink-rose hover:bg-tint-rose transition-colors"
                    >
                      <LogOut className="w-4 h-4" /> Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <ViewingAsBanner />

        {/* Search gets its own row on phones, where the bar has no room. */}
        <div className="md:hidden relative z-10 px-3 py-2.5 border-b border-line bg-surface">
          <GlobalSearch allowedHrefs={allowedHrefs} />
        </div>

        <div className="relative z-10 flex-1 overflow-y-auto px-4 py-6 md:px-8 md:py-7">
          <div className="w-full max-w-[1600px] mx-auto">{children}</div>
        </div>
      </main>
    </div>
    <PhoneWidget />
    </PhoneProvider>
  );
}
