"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight, Bell, BellRing, Building2, Check, ChevronRight, KeyRound, LogOut, MessageSquare,
  Monitor, Moon, Palette, Phone, Plug, Receipt, Shield, Sun, User, Users, CalendarDays, Unplug,
  Sparkles, FileText, ListTodo,
} from "lucide-react";
import Header from "@/components/layout/Header";
import { Switch } from "@/components/pbx/ui";
import PersonAvatar from "@/components/ui/PersonAvatar";
import ChangePasswordForm from "@/components/auth/ChangePasswordForm";
import { ManageTagsButton } from "@/components/messages/ManageTags";
import { useAuth } from "@/lib/auth-context";
import { useTheme } from "@/lib/theme-context";
import { useToast } from "@/lib/toast";
import { useConfirm } from "@/lib/confirm";
import { useEmployees } from "@/lib/db/employees";
import { useMessageTags } from "@/lib/use-message-tags";
import { hasPageAccess } from "@/lib/nav-pages";
import { markSeen } from "@/lib/use-portal-notifications";
import { isDesktopApp } from "@/lib/desktop-app";
import { setCallAlerts, setTextAlerts, useCallAlerts, useTextAlerts } from "@/lib/call-alerts";

const noSub = () => () => {};
import { supabase } from "@/lib/supabase/client";

/**
 * Settings: one place for a person's own preferences (profile, look,
 * alerts, sign-in) and, for administrators, how their workspace runs.
 * Each section links to the page that owns the detail rather than copying
 * it, so there's one place to change anything.
 */

type SectionKey = "profile" | "appearance" | "notifications" | "security" | "calendars" | "messages" | "workspace" | "ai" | "team";

interface SectionDef {
  key: SectionKey;
  label: string;
  hint: string;
  icon: typeof User;
  group: "You" | "Workspace";
}

const SECTIONS: SectionDef[] = [
  { key: "profile", label: "Profile", hint: "Name, picture and contact details", icon: User, group: "You" },
  { key: "appearance", label: "Appearance", hint: "Light or dark", icon: Palette, group: "You" },
  { key: "notifications", label: "Notifications", hint: "Alerts and the bell", icon: Bell, group: "You" },
  { key: "security", label: "Sign-in & security", hint: "Password and devices", icon: Shield, group: "You" },
  { key: "calendars", label: "Calendars", hint: "Connected calendars", icon: CalendarDays, group: "You" },
  { key: "messages", label: "Messages", hint: "Conversation tags", icon: MessageSquare, group: "Workspace" },
  { key: "workspace", label: "Workspace", hint: "Your account and its tools", icon: Building2, group: "Workspace" },
  { key: "ai", label: "AI features", hint: "What AI does for your team", icon: Sparkles, group: "Workspace" },
  { key: "team", label: "Team & access", hint: "Who runs the portal", icon: Users, group: "Workspace" },
];

// ── Building blocks ────────────────────────────────────────────────────────

function Card({ title, description, children, footer }: { title: string; description?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <section className="card overflow-hidden">
      <div className="px-5 py-4 border-b border-line">
        <h2 className="font-display text-[15px] font-bold text-fg">{title}</h2>
        {description && <p className="text-[13px] text-fg-muted mt-0.5">{description}</p>}
      </div>
      <div className="divide-y divide-line-soft">{children}</div>
      {footer && <div className="px-5 py-3 border-t border-line bg-surface-2/40">{footer}</div>}
    </section>
  );
}

/** One setting: what it is on the left, its control on the right. */
function Row({ title, description, children, icon: Icon }: { title: React.ReactNode; description?: React.ReactNode; children?: React.ReactNode; icon?: typeof User }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6 px-5 py-4">
      <div className="flex items-start gap-3 min-w-0 flex-1">
        {Icon && <span className="mt-0.5 w-8 h-8 rounded-full bg-brand-tint text-brand-strong flex items-center justify-center shrink-0"><Icon className="w-4 h-4" /></span>}
        <div className="min-w-0">
          <p className="text-sm font-semibold text-fg">{title}</p>
          {description && <div className="text-[13px] text-fg-muted mt-0.5">{description}</div>}
        </div>
      </div>
      {children && <div className="shrink-0 flex items-center gap-2">{children}</div>}
    </div>
  );
}

function LinkRow({ href, icon: Icon, title, description }: { href: string; icon: typeof User; title: string; description: string }) {
  return (
    <Link href={href} className="group flex items-center gap-3 px-5 py-3.5 hover:bg-surface-2 transition-colors">
      <span className="w-8 h-8 rounded-full bg-surface-2 text-fg-muted group-hover:bg-brand-tint group-hover:text-brand-strong flex items-center justify-center shrink-0 transition-colors"><Icon className="w-4 h-4" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-fg">{title}</span>
        <span className="block text-[13px] text-fg-muted truncate">{description}</span>
      </span>
      <ChevronRight className="w-4 h-4 text-fg-subtle group-hover:text-fg transition-colors" />
    </Link>
  );
}

// ── Sections ───────────────────────────────────────────────────────────────

function ProfileSection() {
  const { authUser } = useAuth();
  if (!authUser) return null;
  return (
    <Card title="Profile" description="How you appear to your team across the portal.">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 px-5 py-5">
        <PersonAvatar name={authUser.displayName} email={authUser.email} size="xl" tip={false} />
        <div className="min-w-0 flex-1">
          <p className="font-display text-xl font-bold text-fg truncate">{authUser.displayName}</p>
          <p className="text-[13px] text-fg-muted truncate">{authUser.email}</p>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {authUser.employeeRole && <span className="badge badge-neutral">{authUser.employeeRole}</span>}
            <span className={`badge ${authUser.isAdmin ? "badge-brand" : "badge-neutral"}`}>
              <Shield className="w-3 h-3" /> {authUser.isAdmin ? "Administrator" : "Contributor"}
            </span>
          </div>
        </div>
        <Link href="/account" className="btn btn-secondary self-start sm:self-center" data-tip="Change your name, picture, phone and other details">
          Edit profile <ArrowRight />
        </Link>
      </div>
    </Card>
  );
}

function AppearanceSection() {
  const { theme, toggleTheme } = useTheme();
  const toast = useToast();
  const pick = (mode: "light" | "dark") => {
    if (mode === theme) return;
    toggleTheme();
    toast.success(mode === "dark" ? "Dark mode on" : "Light mode on");
  };
  const options = [
    { key: "light" as const, label: "Light", hint: "Warm off-white", icon: Sun },
    { key: "dark" as const, label: "Dark", hint: "Easy on the eyes at night", icon: Moon },
  ];
  return (
    <Card title="Appearance" description="Choose how the portal looks on this computer.">
      <div className="grid sm:grid-cols-2 gap-3 px-5 py-5">
        {options.map((o) => {
          const on = theme === o.key;
          return (
            <button
              key={o.key}
              type="button"
              onClick={() => pick(o.key)}
              aria-pressed={on}
              data-tip={on ? `${o.label} mode is on` : `Switch to ${o.label.toLowerCase()} mode`}
              className={`group relative text-left rounded-2xl border-2 p-3 transition-colors ${on ? "border-brand" : "border-line hover:border-line-strong"}`}
            >
              {/* A miniature of the portal in that theme. */}
              <div className={`h-24 rounded-xl overflow-hidden flex ${o.key === "dark" ? "bg-[#17110f]" : "bg-[#f6f1ec]"}`}>
                <div className={`w-1/4 h-full ${o.key === "dark" ? "bg-[#211916]" : "bg-[#fffdfb]"} p-2 space-y-1.5`}>
                  <span className="block h-1.5 w-3/4 rounded-full bg-[#df3700]" />
                  <span className={`block h-1.5 w-full rounded-full ${o.key === "dark" ? "bg-white/15" : "bg-black/10"}`} />
                  <span className={`block h-1.5 w-2/3 rounded-full ${o.key === "dark" ? "bg-white/15" : "bg-black/10"}`} />
                </div>
                <div className="flex-1 p-2.5 space-y-2">
                  <span className={`block h-2 w-1/2 rounded-full ${o.key === "dark" ? "bg-white/30" : "bg-black/25"}`} />
                  <div className={`rounded-lg p-2 space-y-1.5 ${o.key === "dark" ? "bg-[#241c19]" : "bg-white"}`}>
                    <span className={`block h-1.5 w-full rounded-full ${o.key === "dark" ? "bg-white/15" : "bg-black/10"}`} />
                    <span className={`block h-1.5 w-4/5 rounded-full ${o.key === "dark" ? "bg-white/15" : "bg-black/10"}`} />
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 mt-3">
                <o.icon className="w-4 h-4 text-fg-muted" />
                <span className="text-sm font-semibold text-fg">{o.label}</span>
                <span className="text-xs text-fg-subtle">{o.hint}</span>
                {on && <span className="ml-auto w-5 h-5 rounded-full bg-brand text-white flex items-center justify-center"><Check className="w-3 h-3" /></span>}
              </div>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

function NotificationsSection() {
  const { authUser } = useAuth();
  const toast = useToast();
  const supported = typeof window !== "undefined" && "Notification" in window;
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">(() => (supported ? Notification.permission : "unsupported"));

  const inDesktop = useSyncExternalStore(noSub, isDesktopApp, () => false);
  const alertsOn = useCallAlerts(authUser?.email);
  const textsOn = useTextAlerts(authUser?.email);
  const needsPermission = !inDesktop && alertsOn && permission !== "granted";
  const textsNeedPermission = !inDesktop && textsOn && permission !== "granted";

  const askPermission = async () => {
    if (inDesktop || !supported || Notification.permission !== "default") return true;
    const p = await Notification.requestPermission();
    setPermission(p);
    if (p !== "granted") { toast.error("Your browser didn't allow notifications"); return false; }
    return true;
  };

  const toggleAlerts = async (on: boolean) => {
    if (!authUser?.email) return;
    setCallAlerts(authUser.email, on);
    if (on && !(await askPermission())) return;
    toast.success(on ? "Incoming call alerts are on" : "Incoming call alerts are off");
  };

  const toggleTexts = async (on: boolean) => {
    if (!authUser?.email) return;
    setTextAlerts(authUser.email, on);
    if (on && !(await askPermission())) return;
    toast.success(on ? "New text alerts are on" : "New text alerts are off");
  };

  const permissionNote = (retry: () => void) => (
    <span className="block mt-1 text-ink-amber">
      {permission === "denied" ? "Blocked in this browser: allow notifications for this site in your browser's settings."
        : permission === "unsupported" ? "This browser can't show alerts."
        : "Your browser still needs to allow notifications."}
      {permission === "default" && (
        <button type="button" onClick={retry} className="ml-1.5 font-semibold underline underline-offset-2">Allow</button>
      )}
    </span>
  );

  return (
    <Card title="Notifications" description="What reaches you, and where.">
      <Row
        icon={BellRing}
        title="Incoming call alerts"
        description={
          <>
            {inDesktop
              ? "An alert on this computer when your extension rings and the portal isn't in front, even with the window closed to the tray."
              : "An alert when your extension rings and the portal is in another tab or window."}
            {needsPermission && permissionNote(() => void toggleAlerts(true))}
          </>
        }
      >
        <Switch on={alertsOn} onChange={(on) => void toggleAlerts(on)} label="Incoming call alerts" disabled={!authUser?.email} />
      </Row>
      <Row
        icon={MessageSquare}
        title="New text alerts"
        description={
          <>
            {inDesktop
              ? "A card in the corner of the portal when a text arrives in a conversation you can see. The app also alerts you with the window closed."
              : "A card in the corner of the portal when a text arrives in a conversation you can see, and an alert when the portal is in another tab or window."}
            {textsNeedPermission && permissionNote(() => void toggleTexts(true))}
          </>
        }
      >
        <Switch on={textsOn} onChange={(on) => void toggleTexts(on)} label="New text alerts" disabled={!authUser?.email} />
      </Row>
      <Row
        icon={MessageSquare}
        title="Unread texts"
        description="The Messages link in the sidebar shows how many conversations are waiting for a reply."
      >
        <span className="badge badge-green"><Check className="w-3 h-3" /> Always on</span>
      </Row>
      {authUser?.isAdmin && (
        <Row
          icon={Bell}
          title="Portal notifications"
          description={authUser.isStaffAdmin
            ? "The bell lists changes across every customer's portal: users, access, passwords, accounts and settings."
            : "The bell lists changes to your team, access, passwords and settings."}
        >
          <button type="button" onClick={() => { markSeen(authUser.email); toast.success("All notifications marked read"); }} className="btn btn-ghost btn-sm" data-tip="Clear the count on the bell">
            Mark all read
          </button>
          <Link href="/notifications" className="btn btn-secondary btn-sm" data-tip="See every notification">
            Open <ArrowRight />
          </Link>
        </Row>
      )}
    </Card>
  );
}

function SecuritySection() {
  const { authUser, logout } = useAuth();
  const router = useRouter();
  const toast = useToast();
  const confirm = useConfirm();
  const [changing, setChanging] = useState(false);
  const identities = authUser?.user.identities ?? [];
  const hasPassword = identities.some((i) => i.provider === "email");
  const methods = [
    identities.some((i) => i.provider === "azure") && "Microsoft",
    identities.some((i) => i.provider === "google") && "Google",
    hasPassword && "Email and password",
  ].filter(Boolean) as string[];

  const signOutEverywhere = async () => {
    const ok = await confirm({
      title: "Sign out of every device?",
      description: "You'll be signed out here and on every other computer and phone. You'll need to sign in again on each.",
      confirmLabel: "Sign out everywhere",
      variant: "warning",
    });
    if (!ok) return;
    const { error } = await supabase.auth.signOut({ scope: "global" });
    if (error) { toast.error("Couldn't sign out everywhere. Try again."); return; }
    await logout().catch(() => {});
    router.replace("/login");
  };

  return (
    <Card title="Sign-in & security" description="How you get into the portal.">
      <Row
        icon={Shield}
        title="Ways to sign in"
        description={methods.length ? methods.join(" · ") : "No sign-in method found."}
      />
      <div className="px-5 py-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <span className="mt-0.5 w-8 h-8 rounded-full bg-brand-tint text-brand-strong flex items-center justify-center shrink-0"><KeyRound className="w-4 h-4" /></span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-fg">Password</p>
              <p className="text-[13px] text-fg-muted mt-0.5">
                {hasPassword ? "Change the password you sign in with." : "Add a password so you can sign in with your email too."}
              </p>
            </div>
          </div>
          {!changing && (
            <button type="button" onClick={() => setChanging(true)} className="btn btn-secondary btn-sm shrink-0" data-tip={hasPassword ? "Choose a new password" : "Add a password to your sign-in"}>
              {hasPassword ? "Change password" : "Set a password"}
            </button>
          )}
        </div>
        {changing && (
          <div className="mt-4 sm:ml-11 max-w-sm">
            <ChangePasswordForm
              askCurrent={hasPassword}
              onDone={() => { setChanging(false); toast.success(hasPassword ? "Password changed." : "Password set."); }}
            />
            <button type="button" onClick={() => setChanging(false)} className="btn btn-ghost btn-sm mt-2">Cancel</button>
          </div>
        )}
      </div>
      <Row icon={LogOut} title="Devices" description="Signed in somewhere you shouldn't be, like a shared computer? Sign out everywhere at once.">
        <button type="button" onClick={() => void signOutEverywhere()} className="btn btn-danger-ghost btn-sm" data-tip="Ends every session this login has">
          Sign out everywhere
        </button>
      </Row>
    </Card>
  );
}

const MS_LOGO = (
  <svg width="16" height="16" viewBox="0 0 18 18" fill="none" aria-hidden><rect x="1" y="1" width="7.5" height="7.5" fill="#F25022"/><rect x="9.5" y="1" width="7.5" height="7.5" fill="#7FBA00"/><rect x="1" y="9.5" width="7.5" height="7.5" fill="#00A4EF"/><rect x="9.5" y="9.5" width="7.5" height="7.5" fill="#FFB900"/></svg>
);
const G_LOGO = (
  <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>
);

/** Whether this browser holds a calendar connection (the hand-off sets a readable flag cookie). */
function outlookOn() {
  return typeof document !== "undefined" && document.cookie.split("; ").includes("outlook_connected=1");
}

function CalendarsSection() {
  const toast = useToast();
  const confirm = useConfirm();
  const [on, setOn] = useState(outlookOn);
  const [busy, setBusy] = useState(false);

  // Back from Microsoft's sign-in (?outlook=connected|error).
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get("outlook");
    if (!p) return;
    if (p === "connected") toast.success("Outlook connected. Your meetings now show on the Calendar.");
    else toast.error("Outlook didn't connect. Try again.");
    window.history.replaceState(null, "", "/settings#calendars");
  }, [toast]);

  async function disconnect() {
    const ok = await confirm({
      title: "Disconnect Outlook?",
      description: "Your Outlook meetings stop showing on the Calendar here, and Teams chats leave Messages. Nothing is deleted from Outlook, and you can connect again any time.",
      confirmLabel: "Disconnect",
    });
    if (!ok) return;
    setBusy(true);
    const res = await fetch("/api/outlook-calendar/disconnect", { method: "POST" }).catch(() => null);
    setBusy(false);
    if (res?.ok) { setOn(false); toast.success("Outlook disconnected"); }
    else toast.error("Couldn't disconnect. Try again in a moment.");
  }

  return (
    <Card title="Calendars" description="Calendars whose meetings show on the Calendar page, next to your team's.">
      <Row
        title={<span className="flex items-center gap-2">{MS_LOGO}Outlook</span>}
        description={on ? "Your Microsoft 365 calendar. Meetings refresh every minute." : "Show your Microsoft 365 meetings on the Calendar page."}
      >
        {on && <span className="badge badge-green inline-flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-current" />Connected</span>}
        {on ? (
          <>
            <a href="/api/outlook-calendar/connect?next=settings" className="btn btn-secondary btn-sm" data-tip="Sign in again, or switch to another Microsoft account">Reconnect</a>
            <button onClick={() => void disconnect()} disabled={busy} className="btn btn-danger-ghost btn-sm"><Unplug /> Disconnect</button>
          </>
        ) : (
          <a href="/api/outlook-calendar/connect?next=settings" className="btn btn-primary btn-sm">Connect Outlook</a>
        )}
      </Row>
      <Row title={<span className="flex items-center gap-2">{G_LOGO}Google Calendar</span>} description="Not available yet. Tell Atlantis Utility if you'd like it.">
        <span className="badge badge-neutral">Coming soon</span>
      </Row>
    </Card>
  );
}

function MessagesSection() {
  const { tags } = useMessageTags();
  return (
    <Card title="Messages" description="Shared by everyone on your account.">
      <Row
        icon={MessageSquare}
        title="Conversation tags"
        description={
          tags.length ? (
            <span className="flex flex-wrap gap-1.5 mt-1.5">
              {tags.map((t) => <span key={t.key} className={`badge ${t.className}`}>{t.label}</span>)}
            </span>
          ) : "No tags yet."
        }
      >
        <ManageTagsButton className="btn btn-secondary btn-sm" />
      </Row>
    </Card>
  );
}

function WorkspaceSection() {
  const { authUser } = useAuth();
  if (!authUser) return null;
  const access = authUser.access;
  const links = [
    { href: "/employees", icon: Users, title: "Users", description: "Add people, set roles and page access", show: hasPageAccess("/employees", access) },
    { href: "/integrations", icon: Plug, title: "Integrations", description: "Connect the tools your team already uses", show: hasPageAccess("/integrations", access) },
    { href: "/billing", icon: Receipt, title: "Billing", description: "Plan, invoices and payment method", show: hasPageAccess("/billing", access) },
    { href: "/phone-system", icon: Phone, title: "Phone system", description: "Extensions, numbers, schedules and menus", show: authUser.isStaffAdmin },
    { href: "/logs", icon: Monitor, title: "Logs", description: "Activity recorded in this browser", show: hasPageAccess("/logs", access) },
  ].filter((l) => l.show);
  return (
    <Card title="Workspace" description="The account you're working in.">
      <Row icon={Building2} title={authUser.account?.name ?? "Your account"} description={authUser.viewingAs ? "You're viewing this customer's portal as Atlantis staff." : "Your team's portal."}>
        <span className={`badge ${authUser.account?.status === "suspended" ? "badge-rose" : "badge-green"}`}>
          {authUser.account?.status === "suspended" ? "Suspended" : "Active"}
        </span>
      </Row>
      {links.map((l) => <LinkRow key={l.href} {...l} />)}
    </Card>
  );
}

type AiFeature = "assistant" | "summaries" | "call_tasks";
const AI_ROWS: Array<{ key: AiFeature; icon: typeof User; title: string; description: string; on: string }> = [
  { key: "assistant", icon: Sparkles, title: "AI assistant", description: "Ask about calls, texts, tasks and the calendar by typing or speaking, or have it add tasks, send texts and save contacts after you confirm. Adds an Ask button to the top bar for everyone on this account.", on: "The assistant is on. Look for Ask in the top bar." },
  { key: "summaries", icon: FileText, title: "Call summaries", description: "A short written summary and next steps for a call, from its transcript, in the call's details.", on: "Call summaries are on." },
  { key: "call_tasks", icon: ListTodo, title: "Follow-up tasks from calls", description: "After an answered outside call, files a Follow-up task for whoever took it when the call left something to do. Only calls from the moment it's turned on.", on: "Follow-up tasks from calls are on." },
];

/** Each AI feature's on/off for this account: all off until an administrator turns them on. */
function AiSection() {
  const toast = useToast();
  const [state, setState] = useState<{ features: Record<AiFeature, boolean>; missingFeatures: AiFeature[]; available: boolean } | null>(null);
  const [saving, setSaving] = useState<AiFeature | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/settings/ai").then((r) => (r.ok ? r.json() : null)).then((d) => { if (live && d?.features) setState(d); }).catch(() => {});
    return () => { live = false; };
  }, []);
  async function change(feature: AiFeature, on: boolean) {
    setSaving(feature);
    try {
      const res = await fetch("/api/settings/ai", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ feature, on }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't save that.");
      setState((x) => (x ? { ...x, features: { ...x.features, [feature]: on } } : x));
      if (feature === "assistant") window.dispatchEvent(new Event("assistant-setting"));
      const row = AI_ROWS.find((r) => r.key === feature)!;
      toast.success(on ? row.on : `${row.title} turned off.`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't save that.");
    } finally {
      setSaving(null);
    }
  }
  return (
    <Card title="AI features" description="Each one is off until you turn it on, and applies to everyone on this account.">
      {state && !state.available && (
        <p className="mx-5 mt-4 rounded-xl border border-line bg-surface-2 p-3 text-[13px] text-fg-muted">AI features aren&apos;t available for the portal yet, so they can&apos;t be turned on.</p>
      )}
      {AI_ROWS.map((r) => {
        const missing = state?.missingFeatures.includes(r.key);
        return (
          <Row key={r.key} icon={r.icon} title={r.title} description={missing ? "Run supabase/migration-ai-features.sql first." : r.description}>
            <Switch on={Boolean(state?.features[r.key])} onChange={(on) => change(r.key, on)} label={r.title} disabled={!state || !state.available || missing || saving !== null} />
          </Row>
        );
      })}
    </Card>
  );
}

function TeamSection() {
  const employees = useEmployees();
  const admins = useMemo(() => employees.filter((e) => e.accessRole === "Administrator"), [employees]);
  const others = employees.length - admins.length;
  return (
    <Card
      title="Team & access"
      description="Administrators can add people, change roles and decide which pages each person sees."
      footer={
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-fg-subtle">Roles and page access are set on each person&apos;s profile.</p>
          <Link href="/employees" className="btn btn-secondary btn-sm" data-tip="Open the Users page">Manage users <ArrowRight /></Link>
        </div>
      }
    >
      <div className="grid grid-cols-2 divide-x divide-line-soft">
        <div className="px-5 py-4">
          <p className="font-display text-2xl font-bold text-fg tabular-nums">{admins.length}</p>
          <p className="text-xs text-fg-muted">Administrator{admins.length === 1 ? "" : "s"}</p>
        </div>
        <div className="px-5 py-4">
          <p className="font-display text-2xl font-bold text-fg tabular-nums">{Math.max(0, others)}</p>
          <p className="text-xs text-fg-muted">Contributor{others === 1 ? "" : "s"}</p>
        </div>
      </div>
      {admins.length > 0 && (
        <ul className="divide-y divide-line-soft">
          {admins.map((a) => (
            <li key={a.id}>
              <Link href={`/employees/${a.id}`} className="group flex items-center gap-3 px-5 py-3 hover:bg-surface-2 transition-colors">
                <PersonAvatar name={a.name} email={a.email} avatar={a.avatar ?? null} gender={a.gender ?? null} size="md" tip={false} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-fg truncate">{a.name}</span>
                  <span className="block text-xs text-fg-muted truncate">{a.email}</span>
                </span>
                <span className="badge badge-brand"><Shield className="w-3 h-3" /> Administrator</span>
                <ChevronRight className="w-4 h-4 text-fg-subtle group-hover:text-fg transition-colors" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

// ── Page ───────────────────────────────────────────────────────────────────

export default function SettingsPage() {
  const { authUser } = useAuth();
  const isAdmin = Boolean(authUser?.isAdmin);
  const sections = SECTIONS.filter((s) => {
    if (s.key === "workspace" || s.key === "ai" || s.key === "team") return isAdmin;
    if (s.key === "messages") return hasPageAccess("/messages", authUser?.access);
    return true;
  });
  const [active, setActive] = useState<SectionKey>(() => {
    if (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("outlook")) return "calendars";
    const h = typeof window !== "undefined" ? window.location.hash.slice(1) : "";
    return (SECTIONS.some((s) => s.key === h) ? h : "profile") as SectionKey;
  });
  // A link straight to a section (/settings#security) works after load too.
  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash.slice(1);
      if (SECTIONS.some((s) => s.key === h)) setActive(h as SectionKey);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const current = sections.some((s) => s.key === active) ? active : "profile";
  const go = (key: SectionKey) => {
    setActive(key);
    history.replaceState(null, "", `#${key}`);
  };
  const groups = ["You", "Workspace"] as const;

  return (
    <div className="max-w-6xl">
      <Header title="Settings" subtitle="Your preferences, and how your workspace runs." />

      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[15rem_minmax(0,1fr)] gap-6 items-start">
        {/* Section list: a rail on desktop, a scrolling row on phones. */}
        <nav aria-label="Settings sections" className="min-w-0 lg:sticky lg:top-4">
          <div className="flex lg:flex-col gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:card lg:p-2">
            {groups.map((g) => {
              const items = sections.filter((s) => s.group === g);
              if (!items.length) return null;
              return (
                <div key={g} className="contents lg:block">
                  <p className="hidden lg:block px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-[0.08em] text-fg-subtle">{g}</p>
                  {items.map((s) => {
                    const on = current === s.key;
                    return (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => go(s.key)}
                        aria-current={on ? "page" : undefined}
                        data-tip={s.hint}
                        className={`shrink-0 lg:w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors ${
                          on ? "bg-brand-tint text-brand-strong font-semibold" : "text-fg-muted hover:text-fg hover:bg-surface-2 max-lg:border max-lg:border-line max-lg:bg-surface"
                        }`}
                      >
                        <s.icon className="w-4 h-4 shrink-0" />
                        <span className="whitespace-nowrap">{s.label}</span>
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </nav>

        <div className="min-w-0 space-y-6">
          {current === "profile" && <ProfileSection />}
          {current === "appearance" && <AppearanceSection />}
          {current === "notifications" && <NotificationsSection />}
          {current === "security" && <SecuritySection />}
          {current === "calendars" && <CalendarsSection />}
          {current === "messages" && <MessagesSection />}
          {current === "workspace" && isAdmin && <WorkspaceSection />}
          {current === "ai" && isAdmin && <AiSection />}
          {current === "team" && isAdmin && <TeamSection />}
        </div>
      </div>
    </div>
  );
}
