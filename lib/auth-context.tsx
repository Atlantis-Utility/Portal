"use client";

import { desktop } from "@/lib/desktop-app";
import { forgetPushToken, isNativeApp, openSignInInBrowser } from "@/lib/native-app";
import React, { createContext, useContext, useEffect, useRef, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabase/client";
import { MS_USER_SCOPES } from "./microsoft/scopes";
import { adminDashboardWidgets, defaultDashboardWidgets } from "./dashboard-widgets";
import { defaultPageOptions } from "./page-options";
import { setStorageAccount } from "./account-storage";

/** The account a session works in, as the server decided it (/api/me). */
export interface AccountInfo {
  id: string;
  name: string;
  domain: string;
  isHome: boolean;
  status: "active" | "suspended";
}

export interface AuthUser {
  user: User;
  /**
   * The account this session acts on: the person's own, or the customer an
   * Atlantis administrator is viewing. Null until the server has answered
   * (or before supabase/migration-accounts.sql has been run).
   */
  account: AccountInfo | null;
  /** An Atlantis administrator: may open Accounts and view any customer. */
  isStaffAdmin: boolean;
  /** On Atlantis's own team (as opposed to a customer's). */
  isStaff: boolean;
  /** An Atlantis administrator currently looking at a customer's account. */
  viewingAs: boolean;
  employeeId: string | null;
  isAdmin: boolean;
  displayName: string;
  email: string;
  employeeRole: string | null;
  employeeAccessRole: string | null;
  /**
   * The employees row this login actually resolves to, by profile link OR by
   * email. Distinct from `employeeId`, which mirrors user_profiles.employee_id
   * and is null for admins — other pages read that as "no linked profile", so
   * it must keep its meaning. Use this one for permissions.
   */
  accessEmployeeId: string | null;
  /**
   * Administrator, or a bootstrap admin with no employee record. Gates
   * record-level visibility too: everyone else sees only what they're assigned
   * (see lib/visibility.ts). Page-level grants still apply on top — an
   * unrestricted user can still have an individual page revoked.
   */
  isUnrestricted: boolean;
  /** Allowed page hrefs — undefined means unrestricted (Administrator, or no employee record). */
  access: string[] | undefined;
  /**
   * Grants that sit inside a page rather than deciding whether you reach
   * it — today only whether Customers shows balances and what we pay for
   * a circuit (lib/page-options.ts). A plain list, never undefined: an
   * option absent from it means not granted, for an administrator as much
   * as anyone else. Read it with hasPageOption().
   */
  pageOptions: string[];
  /**
   * Which dashboard panels this person sees. undefined means all of them,
   * which is now only a login with no employee record behind it; otherwise
   * the granted list, which defaults to their own day until somebody
   * widens it. An administrator gets a list as well, since one panel (the
   * clock) is granted rather than implied. See lib/dashboard-widgets.ts.
   */
  dashboardWidgets: string[] | undefined;
}

interface AuthContextValue {
  authUser:              AuthUser | null;
  loading:               boolean;
  /**
   * Why a session that authenticated fine was still turned away, for the
   * sign-in page to show. Empty in the normal case.
   */
  authError:             string | null;
  login:                 (email: string, password: string) => Promise<void>;
  loginWithMicrosoft:    () => Promise<void>;
  loginWithGoogle:       () => Promise<void>;
  reverifyMicrosoftForVault: () => Promise<void>;
  logout:                () => Promise<void>;
  resetPassword:         (email: string) => Promise<void>;
  updateDisplayName:     (name: string) => Promise<void>;
}

/**
 * The signed-in shell as it was last time, so a reload paints at once
 * instead of waiting on /api/me and the profile reads (about a second).
 * Per user, a week at most, cleared on sign-out. Only what the shell shows:
 * it grants nothing, since every API route and the database decide again.
 */
const SNAPSHOT_PREFIX = "portal-shell:";
const SNAPSHOT_MAX_AGE = 7 * 24 * 60 * 60 * 1000;

function readSnapshot(uid: string): Omit<AuthUser, "user"> | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_PREFIX + uid);
    if (!raw) return null;
    const { savedAt, value } = JSON.parse(raw) as { savedAt: number; value: Omit<AuthUser, "user"> };
    return Date.now() - savedAt < SNAPSHOT_MAX_AGE && value ? value : null;
  } catch {
    return null;
  }
}

function saveSnapshot(next: AuthUser): AuthUser {
  try {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { user, ...value } = next;
    localStorage.setItem(SNAPSHOT_PREFIX + next.user.id, JSON.stringify({ savedAt: Date.now(), value }));
  } catch {
    // Only costs the instant paint next time.
  }
  return next;
}

function clearSnapshots() {
  try {
    for (const key of Object.keys(localStorage)) if (key.startsWith(SNAPSHOT_PREFIX)) localStorage.removeItem(key);
  } catch {
    // Nothing stored, then.
  }
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** How this session was signed in ("password", "oauth"…), from the access token's amr claim. */
function sessionMethod(accessToken: string | undefined): string | null {
  try {
    const part = (accessToken ?? "").split(".")[1];
    if (!part) return null;
    const claims = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { amr?: Array<{ method?: string; timestamp?: number }> };
    const latest = [...(claims.amr ?? [])].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))[0];
    return latest?.method ?? null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [loading, setLoading]   = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  // Tracks whether we've completed at least one profile load for the current
  // session — see the silent-reload guard below.
  const initializedRef = useRef(false);
  // The user id a profile load is currently running for, so the two startup
  // triggers below can't both run one.
  const inFlightRef = useRef<string | null>(null);

  useEffect(() => {
    // On startup getSession() and onAuthStateChange's INITIAL_SESSION both
    // fire for the same user, and `initializedRef` is only set once a load
    // *finishes* — so the second used to start before the first had resolved,
    // duplicating every profile query and racing the user_profiles insert in
    // loadProfileInner (one of the two then loses on the unique key).
    // Collapse concurrent loads for the same user into the one already
    // running; it would fetch exactly the same rows.
    async function loadProfile(user: User, silent: boolean) {
      if (inFlightRef.current === user.id) return;
      inFlightRef.current = user.id;
      try {
        await loadProfileInner(user, silent);
      } finally {
        inFlightRef.current = null;
      }
    }

    async function loadProfileInner(user: User, silent: boolean) {
      // Keep loading true while we fetch the profile — prevents AuthGuard
      // from redirecting to /login during the async lookup. Skipped once
      // we already have a loaded session: see the call site below for why.
      if (!silent) setLoading(true);

      let employeeId: string | null = null;
      // Never assumed: an administrator is someone whose employee record
      // says so, and nothing else.
      let isAdmin = false;

      // user_profiles and employees (matched by email) don't depend on each
      // other, so fire both in parallel instead of waiting on one to resolve
      // before starting the next — halves the round-trip time on every load.
      // Email matched without regard to case (Microsoft can hand back
      // "Yash.H@…" for an address stored as "yash.h@…"), with ILIKE's own
      // wildcards escaped so an underscore in an address stays literal.
      const emailPattern = (user.email ?? "").replace(/[\\%_]/g, (c) => `\\${c}`);
      const [profileResult, employeeByEmailResult, meResult] = await Promise.allSettled([
        supabase.from("user_profiles").select("employee_id, is_admin").eq("uid", user.id).maybeSingle(),
        supabase.from("employees").select("id, name, data").ilike("email", emailPattern).maybeSingle(),
        // The account, decided on the server (lib/tenancy.ts).
        fetch("/api/me", { cache: "no-store" }).then(async (r) => (r.ok ? await r.json() : null)),
      ]);
      const me = meResult.status === "fulfilled"
        ? (meResult.value as { account?: AccountInfo; isStaff?: boolean; isStaffAdmin?: boolean; viewingAs?: boolean } | null)
        : null;

      const employeeByEmail =
        employeeByEmailResult.status === "fulfilled" ? employeeByEmailResult.value.data : null;
      const employeeRole = (employeeByEmail?.data as { accessRole?: string } | undefined)?.accessRole;

      // Authenticating is not the same as being let in. Sign-up is open at
      // the Supabase end and the anon key ships in the browser bundle, so
      // anyone could create an account against this project; before this
      // check, the first load then handed them a profile with is_admin true
      // and, with no employee row to restrict them, every page in the
      // sidebar. An account has to correspond to somebody we employ, or to
      // a profile that was already admitted.
      //
      // Both queries have to have actually answered: a failed lookup is not
      // evidence of absence, and locking a real administrator out because
      // the table was briefly unreachable is the worse mistake.
      //
      // "Answered" means no error, not merely a fulfilled promise: the
      // Supabase client never rejects, it resolves with { data: null, error }.
      // Checking only `fulfilled` read every failed lookup as "not an
      // employee" - and the likeliest failure is the request that lands
      // as the access token expires, so people were signed out roughly an
      // hour into every session, or on coming back to a backgrounded tab.
      const answered = (r: typeof profileResult | typeof employeeByEmailResult) =>
        r.status === "fulfilled" && !r.value.error;
      if (
        answered(profileResult) &&
        profileResult.status === "fulfilled" &&
        !profileResult.value.data &&
        answered(employeeByEmailResult) &&
        !employeeByEmail
      ) {
        console.warn("[auth] no employee record for", user.email);
        setAuthError(
          "That account isn't set up for this workspace. Ask an administrator to add you on the Users page.",
        );
        setAuthUser(null);
        clearSnapshots();
        setLoading(false);
        await supabase.auth.signOut();
        return;
      }

      // A background refresh whose lookups failed has nothing new to say:
      // keep the profile already loaded rather than rebuilding permissions
      // from an empty answer until the next refresh.
      if (silent && (!answered(profileResult) || !answered(employeeByEmailResult))) {
        console.warn("[auth] profile refresh failed; keeping the current session as it was");
        return;
      }

      if (profileResult.status === "fulfilled" && profileResult.value.data) {
        const profile = profileResult.value.data;
        employeeId = profile.employee_id ?? null;
        isAdmin    = employeeRole === "Administrator";
      } else if (profileResult.status === "fulfilled") {
        // First sign-in for somebody on the employee list. is_admin here is
        // what requireAdmin() trusts for the admin-only API routes, so it
        // follows the access role on their employee record rather than
        // being true for everyone who ever signs in.
        isAdmin = employeeRole === "Administrator";
        try {
          await supabase.from("user_profiles").insert({
            uid:          user.id,
            email:        user.email,
            display_name: user.user_metadata?.display_name ?? "",
            employee_id:  employeeByEmail?.id ?? null,
            is_admin:     isAdmin,
          });
        } catch (err) {
          console.warn("[auth] profile insert failed:", err);
        }
      } else {
        // Profile table unreachable: carry on from the employee record,
        // which is what decides everything anyway. Not an administrator
        // unless that record says so.
        console.warn("[auth] profile fetch failed, proceeding with auth-only session:", profileResult.reason);
        isAdmin = employeeRole === "Administrator";
      }

      // The employee row matched by email is the person - identity is by
      // email, never by user_profiles.employee_id, which its owner can write
      // and so could point at somebody else's record.
      const employeeRow = employeeByEmail;

      const employeeName = employeeRow?.name ?? null;
      const employeeExtra = employeeRow?.data as
        | { role?: string; accessRole?: string; access?: string[]; dashboard?: string[]; pageOptions?: string[] }
        | undefined;

      const displayName = user.user_metadata?.display_name || employeeName || user.email?.split("@")[0] || "User";
      if (employeeId) {
        localStorage.setItem("current_user_id", employeeId);
      } else {
        localStorage.removeItem("current_user_id");
      }
      localStorage.setItem("current_user_name", displayName);
      if (me?.account) setStorageAccount(me.account);

      // Permissions resolve off the employee row found by EITHER route.
      // user_profiles.employee_id is null in practice — the first-sign-in
      // insert above never fills it — so keying access off it alone meant
      // `access` was always undefined and every page stayed visible no matter
      // what the Employees page had granted.
      const accessEmployeeId = employeeId ?? employeeRow?.id ?? null;

      // The Employees page labels this role "Administrator: Full access", so it
      // decides for anyone who has an employee record. user_profiles.is_admin
      // only applies to logins with no employee row at all (bootstrap admin) —
      // otherwise it would override every grant, since first sign-in sets it
      // true for everybody.
      const unrestricted = employeeExtra?.accessRole === "Administrator";

      setAuthError(null);
      setAuthUser((prev) => {
      // An Administrator on Atlantis's own team holds every page and option
      // whatever their saved list says; customers' administrators go by it.
      const staffAdmin = unrestricted && (me ? Boolean(me.isStaffAdmin) : Boolean(prev?.isStaffAdmin));
      return saveSnapshot({
        user,
        // A refresh whose /api/me call failed keeps what the session already knew.
        account:            me ? (me.account ?? null) : (prev?.account ?? null),
        isStaffAdmin:       me ? Boolean(me.isStaffAdmin) : Boolean(prev?.isStaffAdmin),
        isStaff:            me ? Boolean(me.isStaff) : Boolean(prev?.isStaff),
        viewingAs:          me ? Boolean(me.viewingAs) : Boolean(prev?.viewingAs),
        employeeId,
        isAdmin,
        displayName,
        email:              user.email ?? "",
        employeeRole:       employeeExtra?.role ?? null,
        employeeAccessRole: employeeExtra?.accessRole ?? null,
        accessEmployeeId,
        isUnrestricted:     unrestricted,
        // Page grants apply to administrators too: being an administrator
        // decides what *records* you can see, not which pages exist for you,
        // and an admin who was never given the GDMS page has no business
        // seeing it in the sidebar.
        //
        // `undefined` means unrestricted and is kept for the case of an
        // employee row with no access key at all: a brand-new administrator
        // would otherwise land on a shell with nothing in it, including the
        // Employees page they'd need to grant themselves anything. Anyone
        // non-admin still defaults to [], i.e. nothing until granted.
        access:             staffAdmin ? undefined : employeeExtra?.access ?? (unrestricted ? undefined : []),
        pageOptions:        staffAdmin ? defaultPageOptions(true) : employeeExtra?.pageOptions ?? defaultPageOptions(unrestricted),
        // Same shape as `access`: a list means those panels, undefined
        // means all of them. Someone with an employee record and no list
        // yet gets the default rather than everything, since the panels
        // this is here to cover are the ones not everybody should see.
        //
        // An administrator gets a list too, not `undefined`: all the panels
        // less the ones that are only ever granted (the clock), plus any of
        // those their list names. Being an administrator is a reason to see
        // everything about the business, not a reason to be handed a clock
        // nobody asked them to punch.
        dashboardWidgets:   unrestricted
          ? adminDashboardWidgets(employeeExtra?.dashboard)
          : (employeeExtra?.dashboard ?? defaultDashboardWidgets(employeeExtra?.access)),
      });
      });
      setLoading(false);
    }

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session?.user) { setLoading(false); return; }
      // The shell as it was last time, at once; the real answer replaces it
      // a moment later. Nothing here is a permission: every API decides for
      // itself, and the refresh signs out anyone no longer let in.
      const snap = readSnapshot(session.user.id);
      if (snap) {
        if (snap.account) setStorageAccount(snap.account);
        setAuthUser({ ...snap, user: session.user });
        setLoading(false);
        initializedRef.current = true;
      }
      loadProfile(session.user, Boolean(snap)).then(() => { initializedRef.current = true; });
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!session?.user) {
        setAuthUser(null);
        clearSnapshots();
        localStorage.removeItem("current_user_id");
        setLoading(false);
        initializedRef.current = false;
        return;
      }

      // Silently connect Outlook Calendar right after a genuine sign-in (not
      // on every page load / session restore, which fires "INITIAL_SESSION"
      // instead). First time, Microsoft may show a one-time consent screen;
      // after that it's silent since the user already granted access.
      // Only for a Microsoft sign-in. Someone who signed in with a password
      // or through Zoho has no Microsoft account to connect, and sending
      // them to the consent screen on every sign-in put a Microsoft wall in
      // front of the people this app added email sign-in for in the first
      // place.
      // app_metadata.provider is how the login was first made, not how they
      // signed in now: a Microsoft login given a password, signing in with
      // the password, was sent to Microsoft anyway. The session's own record
      // of this sign-in (the token's amr claim) says which it was.
      const signedInWith = session.user.app_metadata?.provider;
      // Not inside the desktop or phone app: Microsoft's page would take over
      // the app's only window (and the browser there has no Microsoft
      // sign-in to reuse). They connect from Settings → Calendars instead.
      if (event === "SIGNED_IN" && signedInWith === "azure" && sessionMethod(session.access_token) !== "password" && !desktop() && !isNativeApp()) {
        try {
          if (!document.cookie.includes("outlook_connected=1")) {
            setTimeout(() => { window.location.href = "/api/outlook-calendar/connect"; }, 800);
          }
        } catch {}
      }

      // Supabase's client silently re-checks/refreshes the session the
      // moment a backgrounded tab regains focus — this fires some auth
      // event (TOKEN_REFRESHED in most versions, but not guaranteed to be
      // only that one) purely as a background credential refresh, not a
      // real sign-in. Gate on "have we already loaded a session" rather
      // than on the specific event name, so this can't reopen depending on
      // exactly which event Supabase happens to fire: re-running the full
      // loadProfile — which flips `loading` back to true, and AuthGuard
      // renders a spinner in place of the whole app while `loading` is
      // true — would unmount (and reset) every open page, drawer, and
      // in-progress form for no reason. Page access changes still reach
      // authUser live via the realtime subscription below, so loading the
      // profile silently (never touching `loading`) loses nothing.
      loadProfile(session.user, initializedRef.current).then(() => { initializedRef.current = true; });
    });

    return () => subscription.unsubscribe();
  }, []);

  // Keep page-access permissions live for the whole session — if an admin changes
  // this employee's access while they're logged in, it takes effect immediately
  // instead of requiring them to log out and back in.
  // Must follow the same resolved id as the initial load — keyed on
  // `employeeId` this never fired at all, since that column is null.
  const accessEmployeeId = authUser?.accessEmployeeId ?? null;
  useEffect(() => {
    if (!accessEmployeeId) return;
    const channel = supabase
      .channel(`auth-employee-${accessEmployeeId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "employees", filter: `id=eq.${accessEmployeeId}` },
        (payload) => {
          const row = payload.new as
            | { data?: { access?: string[]; role?: string; accessRole?: string; dashboard?: string[]; pageOptions?: string[] } }
            | undefined;
          if (!row) return;
          setAuthUser((prev) =>
            prev ? {
              ...prev,
              // Promoting someone to Administrator mid-session has to lift the
              // restriction, not pin them to a stale page list.
              isUnrestricted:     row.data?.accessRole === "Administrator",
              // Same rule as the initial load above: the grant list wins for
              // everyone, and only its absence means unrestricted.
              access:
                prev.isStaffAdmin && row.data?.accessRole === "Administrator" ? undefined
                  : row.data?.access ?? (row.data?.accessRole === "Administrator" ? undefined : []),
              // Revoking billing has to take effect while they're looking
              // at it, like every other grant on this row.
              pageOptions:
                prev.isStaffAdmin && row.data?.accessRole === "Administrator" ? defaultPageOptions(true)
                  : row.data?.pageOptions ?? defaultPageOptions(row.data?.accessRole === "Administrator"),
              dashboardWidgets:
                row.data?.accessRole === "Administrator"
                  ? adminDashboardWidgets(row.data?.dashboard)
                  : (row.data?.dashboard ?? defaultDashboardWidgets(row.data?.access)),
              employeeRole:       row.data?.role ?? prev.employeeRole,
              employeeAccessRole: row.data?.accessRole ?? prev.employeeAccessRole,
            } : prev
          );
        }
      )
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [accessEmployeeId]);

  async function login(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) throw error;
  }

  async function loginWithMicrosoft() {
    // Redirect-based (Supabase OAuth doesn't support popup sign-in like
    // Firebase's signInWithPopup did). Account linking for an email that
    // already has a password-based account is handled by Supabase natively
    // (Authentication → Providers settings), not client-side special-casing.
    // Requests calendar access as part of this same OAuth grant (Supabase's
    // documented pattern for accessing provider tokens — see GoTrueClient's
    // signInWithOAuth scopes option) so Microsoft returns a Calendars.Read
    // refresh token directly to app/auth/callback/route.ts. That means no
    // separate consent screen for calendar sync — see that route for where
    // the token is captured and stored.
    await oauthSignIn("azure", MS_USER_SCOPES);
  }

  /**
   * In a browser: the usual full-page redirect. In the phone app the
   * provider's page opens in the phone's own browser instead (Google won't
   * sign in inside an app), and ?app=1 makes the callback hand back to the app.
   */
  async function oauthSignIn(provider: "azure" | "google", scopes?: string) {
    const app = isNativeApp();
    // The desktop app (desktop/) does the same through the computer's browser.
    const pc = desktop();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        ...(scopes ? { scopes } : {}),
        redirectTo: `${window.location.origin}/auth/callback${app ? "?app=1" : pc ? "?app=desktop" : ""}`,
        skipBrowserRedirect: app || !!pc,
      },
    });
    if (error) throw error;
    if (pc && data?.url) { pc.openExternal(data.url); return; }
    if (app && data?.url && !(await openSignInInBrowser(data.url))) window.location.href = data.url;
  }

  // Google, for customers on Google Workspace. Only someone already on a
  // team list gets an account out of it: the Before User Created hook
  // (supabase/migration-employees-only-login.sql) refuses everyone else.
  // Nothing but sign-in is asked for.
  async function loginWithGoogle() {
    await oauthSignIn("google");
  }

  // Vault "set up your passkey" (first time) and "forgot passkey" both
  // require re-proving control of the employee's Microsoft account first —
  // neither can be gated by "knows the current passkey". This leaves the
  // page (full OAuth redirect, same as loginWithMicrosoft) and comes back to
  // /vault; /auth/callback stamps a short-lived verification the passkey
  // set/reset endpoint checks for.
  async function reverifyMicrosoftForVault() {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "azure",
      options: {
        scopes: MS_USER_SCOPES,
        redirectTo: `${window.location.origin}/auth/callback?vault_verify=1&next=${encodeURIComponent("/vault?ms_verified=1")}`,
      },
    });
    if (error) throw error;
  }

  async function logout() {
    localStorage.removeItem("current_user_id");
    localStorage.removeItem("current_user_name");
    // What this session cached for its account (inbox snapshots) mustn't be
    // waiting for whoever signs in next on this browser.
    try { sessionStorage.clear(); } catch { /* private mode */ }
    clearSnapshots();
    // In the phone app: this phone stops getting their notifications.
    await forgetPushToken();
    await supabase.auth.signOut();
  }

  async function resetPassword(email: string) {
    const { error } = await supabase.auth.resetPasswordForEmail(email);
    if (error) throw error;
  }

  async function updateDisplayName(name: string) {
    const { error } = await supabase.auth.updateUser({ data: { display_name: name } });
    if (error) throw error;
    localStorage.setItem("current_user_name", name);
    setAuthUser((prev) => prev ? { ...prev, displayName: name } : prev);
  }

  return (
    <AuthContext.Provider value={{ authUser, loading, authError, login, loginWithMicrosoft, loginWithGoogle, reverifyMicrosoftForVault, logout, resetPassword, updateDisplayName }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
