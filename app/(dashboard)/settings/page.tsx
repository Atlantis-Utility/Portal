"use client";

import { useState, useEffect } from "react";
import { getAvatarColor, getInitials } from "@/lib/utils";
import { Check, Shield, ShieldOff, Moon, Sun } from "lucide-react";
import { logActivity } from "@/lib/activity-log";
import { useAuth } from "@/lib/auth-context";
import { subscribeUserProfiles, setUserAdmin, type UserProfile } from "@/lib/db/user-profiles";
import { useTheme } from "@/lib/theme-context";

type Tab = "appearance" | "team";

const TABS: { key: Tab; label: string }[] = [
  { key: "appearance", label: "Appearance" },
  { key: "team",       label: "Team"       },
];

// ── Sub-components ─────────────────────────────────────────────────────────

function Toast({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const t = setTimeout(onDone, 2200);
    return () => clearTimeout(t);
  }, [onDone]);
  return (
    <div className="fixed top-5 right-5 flex items-center gap-2 bg-fg text-surface text-sm font-medium px-4 py-2.5 rounded-lg shadow-lg z-50 animate-fade-in">
      <Check className="w-4 h-4 text-surface" />
      {message}
    </div>
  );
}

// ── Tabs ───────────────────────────────────────────────────────────────────

function AppearanceTab({ onSave }: { onSave: (msg: string) => void }) {
  // No "mounted" guard: the theme is read with useSyncExternalStore, and
  // AuthGuard means this page never renders on the server anyway.
  const { theme, toggleTheme } = useTheme();

  function setThemeMode(mode: "light" | "dark") {
    if (mode === theme) return;
    toggleTheme();
    onSave(`Switched to ${mode} mode`);
    logActivity({
      category: "settings",
      action: "Theme changed",
      detail: `Switched to ${mode} mode`,
      metadata: { theme: mode },
    });
  }

  return (
    <div className="space-y-5">
      <div className="card p-5">
        <p className="section-title mb-1">Theme</p>
        <p className="text-[13px] text-fg-muted mb-5">Choose how Atlantis Portal looks for you.</p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-sm">
          {/* Light */}
          <button
            onClick={() => setThemeMode("light")}
            className={`relative flex flex-col items-center gap-3 p-4 rounded-xl border-2 transition-colors ${
              theme === "light"
                ? "border-brand bg-brand-tint"
                : "border-line hover:border-line-strong bg-surface"
            }`}
          >
            <div className="w-full h-16 rounded-lg bg-surface border border-line flex items-center justify-center shadow-xs">
              <Sun className="w-5 h-5 text-fg-muted" />
            </div>
            <span className="text-xs font-medium text-fg">Light</span>
            {theme === "light" && (
              <span className="absolute top-2 right-2 w-4 h-4 rounded-full bg-brand flex items-center justify-center">
                <Check className="w-2.5 h-2.5 text-white" />
              </span>
            )}
          </button>

          {/* Dark */}
          <button
            onClick={() => setThemeMode("dark")}
            className={`relative flex flex-col items-center gap-3 p-4 rounded-xl border-2 transition-colors ${
              theme === "dark"
                ? "border-brand bg-brand-tint"
                : "border-line hover:border-line-strong bg-surface"
            }`}
          >
            <div className="w-full h-16 rounded-lg bg-fg/85 border border-line-strong flex items-center justify-center">
              <Moon className="w-5 h-5 text-surface/70" />
            </div>
            <span className="text-xs font-medium text-fg">Dark</span>
            {theme === "dark" && (
              <span className="absolute top-2 right-2 w-4 h-4 rounded-full bg-brand flex items-center justify-center">
                <Check className="w-2.5 h-2.5 text-white" />
              </span>
            )}
          </button>
        </div>

        {/* Quick toggle */}
        <div className="mt-5 pt-5 border-t border-line flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-fg">Dark mode</p>
            <p className="text-[13px] text-fg-muted mt-0.5">Toggle between light and dark appearance</p>
          </div>
          <button
            data-toggle
            onClick={() => { toggleTheme(); onSave(theme === "light" ? "Dark mode on" : "Light mode on"); }}
            className={`shrink-0 w-10 h-6 rounded-full flex items-center px-1 transition-colors focus:outline-none ${
              theme === "dark" ? "bg-brand" : "bg-line-strong"
            }`}
            aria-checked={theme === "dark"}
            role="switch"
          >
            <div className={`w-4 h-4 rounded-full bg-[#fff] shadow-sm transition-transform duration-150 ${
              theme === "dark" ? "translate-x-4" : "translate-x-0"
            }`} />
          </button>
        </div>
      </div>
    </div>
  );
}

function TeamTab({ onSave }: { onSave: (msg: string) => void }) {
  const { authUser } = useAuth();
  const [profiles, setProfiles] = useState<UserProfile[]>([]);
  const [togglingUid, setTogglingUid] = useState<string | null>(null);

  // Live listener for all user profiles
  useEffect(() => {
    const unsub = subscribeUserProfiles(setProfiles);
    return unsub;
  }, []);

  async function toggleAdmin(profile: UserProfile) {
    if (profile.uid === authUser?.user?.id) return; // can't demote yourself
    setTogglingUid(profile.uid);
    try {
      await setUserAdmin(profile.uid, !profile.isAdmin);
      onSave(profile.isAdmin ? "Admin access revoked" : "Admin access granted");
      logActivity({
        category: "access",
        action: profile.isAdmin ? "Admin access revoked" : "Admin access granted",
        detail: `${profile.isAdmin ? "Removed" : "Granted"} admin access for ${profile.email}`,
        metadata: { uid: profile.uid, email: profile.email },
      });
    } catch {
      onSave("Failed to update access. Try again.");
    } finally {
      setTogglingUid(null);
    }
  }

  // The access role on the employee record, not user_profiles.is_admin:
  // that column was set true for everyone on their first sign-in, so
  // gating on it showed this panel to the whole company.
  if (authUser?.employeeAccessRole !== "Administrator") {
    return (
      <div className="card py-10 px-5 text-center">
        <p className="text-sm text-fg-muted">Only admins can view and manage access.</p>
      </div>
    );
  }

  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-3.5 border-b border-line">
        <p className="section-title">Admin Access</p>
        <p className="text-xs text-fg-subtle mt-0.5">Manage who has admin access to this workspace. Only admins can change this.</p>
      </div>
      {profiles.length === 0 ? (
        <p className="text-sm text-fg-muted text-center py-10">No users yet.</p>
      ) : (
        <div className="overflow-x-auto">
        <table className="w-full min-w-130">
          <thead>
            <tr className="border-b border-line bg-surface-2">
              {["User", "Email", "Admin Access", ""].map((h) => (
                <th key={h} className="text-left text-xs font-medium text-fg-subtle px-4 py-2.5">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {profiles.map((profile) => {
              const isSelf    = profile.uid === authUser.user?.id;
              const colors    = getAvatarColor(profile.email);
              const initials  = getInitials(profile.displayName || profile.email.split("@")[0]);
              const toggling  = togglingUid === profile.uid;
              return (
                <tr key={profile.uid} className="hover:bg-surface-2 transition-colors">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className={`w-8 h-8 rounded-full ${isSelf ? "bg-fg" : colors.bg} ${isSelf ? "text-surface" : colors.text} flex items-center justify-center shrink-0`}>
                        <span className="text-xs font-semibold">{initials}</span>
                      </div>
                      <div>
                        <p className="text-sm font-medium text-fg">
                          {profile.displayName || profile.email.split("@")[0]}
                          {isSelf && <span className="ml-1.5 text-xs text-fg-subtle">(you)</span>}
                        </p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm text-fg-muted">{profile.email}</td>
                  <td className="px-4 py-3">
                    <span className={`badge ${
                      profile.isAdmin
                        ? "badge-blue"
                        : "badge-neutral"
                    }`}>
                      <Shield className="w-3 h-3" />
                      {profile.isAdmin ? "Admin" : "No access"}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {isSelf ? (
                      <span className="text-xs text-fg-subtle">Cannot change own access</span>
                    ) : (
                      <button
                        onClick={() => toggleAdmin(profile)}
                        disabled={toggling}
                        className={`btn btn-sm ${
                          profile.isAdmin
                            ? "btn-danger-ghost"
                            : "btn-secondary"
                        }`}
                      >
                        {toggling ? (
                          "Updating…"
                        ) : profile.isAdmin ? (
                          <><ShieldOff /> Revoke Admin</>
                        ) : (
                          <><Shield /> Grant Admin</>
                        )}
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────

export default function SettingsPage() {
  const { authUser } = useAuth();
  const isAdministrator = authUser?.employeeAccessRole === "Administrator";
  const [activeTab, setActiveTab] = useState<Tab>("appearance");
  const [toast, setToast] = useState<string | null>(null);

  function showToast(msg: string) {
    setToast(msg);
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-6">
        <div>
          <h1 className="text-[22px] leading-7 font-semibold tracking-[-0.015em] text-fg">Settings</h1>
          <p className="text-sm text-fg-muted mt-1">Manage your organization preferences</p>
        </div>
      </div>

      {/* Tabs. Team is an administrator's, so it isn't offered to anyone
          else: a tab that only ever says "you can't see this" is worse
          than no tab. */}
      <div className="border-b border-line mb-5 flex gap-0 overflow-x-auto scrollbar-none [&::-webkit-scrollbar]:hidden">
        {TABS.filter((tab) => tab.key !== "team" || isAdministrator).map((tab) => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`shrink-0 whitespace-nowrap px-4 py-2.5 text-sm font-medium border-b-2 -mb-px transition-colors ${
              activeTab === tab.key
                ? "border-fg text-fg"
                : "border-transparent text-fg-muted hover:text-fg"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "appearance" && <AppearanceTab onSave={showToast} />}
      {activeTab === "team" && isAdministrator && <TeamTab onSave={showToast} />}

      {toast && <Toast message={toast} onDone={() => setToast(null)} />}
    </div>
  );
}
