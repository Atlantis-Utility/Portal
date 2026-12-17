import "server-only";
import type { SystemCtx } from "./guard";
import { PbxError } from "./guard";
import { logChange } from "./changes";
import { core } from "./write";
import { getSubscribers } from "@/lib/ringlogix";

/**
 * How someone signs in to RingLogix's own apps (SNAPmobile, the web app,
 * the user portal) until they're moved to this one.
 *
 * RingLogix doesn't let the API set a password: v2 has no password field on
 * a user (a `password` in PUT answers 202 and is ignored) and v1
 * subscriber/update answers 403 even with Reseller scope (all checked on a
 * throwaway extension 2026-12-07). What it does offer is its own set-up
 * email (v2 POST /users/{u}/email, template welcome_email.php): a link for
 * the person to choose their password. Whether a password exists is read
 * from v1 subscriber `pwd_hash` (empty = never set); the hash itself never
 * leaves this file.
 */

/** RingLogix's web app; correct it with RINGLOGIX_WEB_URL. */
export const WEB_APP_URL = process.env.RINGLOGIX_WEB_URL || "https://app.ringlogix.com";
export const PORTAL_URL = `${(process.env.RINGLOGIX_CORE_URL || "https://core2-mia.ringlogix.com").replace(/\/+$/, "")}/portal/`;

export interface LoginInfo {
  username: string;
  email: string;
  role: string;
  /** "No Portal" can't sign in to the web portal. */
  canSignIn: boolean;
  /** null when RingLogix wouldn't say. */
  passwordSet: boolean | null;
  webAppUrl: string;
  portalUrl: string;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));

async function subscriber(domain: string, user: string): Promise<Record<string, unknown> | null> {
  // The domain's subscriber list (cached a few minutes), not one row: v1 reads are per domain.
  const rows = (await getSubscribers(domain).catch(() => null)) as unknown;
  const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
  return (list as Array<Record<string, unknown>>).find((r) => s(r.user) === user) ?? null;
}

export async function loginInfo(domain: string, user: string, v2: { loginUsername?: string; email: string; role: string }): Promise<LoginInfo> {
  const row = await subscriber(domain, user);
  return {
    username: v2.loginUsername || s(row?.subscriber_login) || `${user}@${domain}`,
    email: v2.email,
    role: v2.role,
    canSignIn: v2.role !== "No Portal",
    passwordSet: row ? Boolean(s(row.pwd_hash)) : null,
    webAppUrl: WEB_APP_URL,
    portalUrl: PORTAL_URL,
  };
}

/** Sends RingLogix's account set-up email, with the link to choose a password. */
export async function sendSetupEmail(ctx: SystemCtx, user: string, email: string): Promise<void> {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new PbxError("Add an email address on the Profile tab first; that's where the set-up link goes.");
  const res = await core("POST", `/domains/${encodeURIComponent(ctx.domain)}/users/${encodeURIComponent(user)}/email`, {
    template: "welcome_email.php",
    subject: "Set up your phone account",
  });
  const ok = res.status >= 200 && res.status < 300;
  await logChange(ctx, {
    resource: "login-email",
    key: user,
    action: "send",
    summary: `Sent the account set-up email to extension ${user} (${email})`,
    ok,
    error: ok ? undefined : `The phone system answered ${res.status}`,
  });
  if (!ok) throw new PbxError(`The phone system didn't send the email (${res.status}).`, 502);
}
