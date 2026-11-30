import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { isEmailConfigured, sendEmail } from "@/lib/email/resend";
import { buildPasswordLinkEmail } from "@/lib/email/password-link-email";
import { authUserByEmail } from "@/lib/passwords";

/**
 * Emails someone a link to set (invite) or reset their password.
 *
 * The link points at *our* /set-password carrying Supabase's one-time token
 * hash rather than at Supabase's /verify endpoint, so it works on any
 * deployment and the token arrives as a query parameter the page can
 * verify. Sent through Resend like everything else the app sends.
 *
 * The caller decides who may be sent one (app/api/auth/password-link for
 * teams, app/api/accounts for a customer's first administrator).
 */
export async function sendPasswordLink(opts: {
  email: string;
  name: string | null;
  kind: "invite" | "reset";
  invitedByName: string | null;
  origin: string;
}): Promise<{ sent: boolean; created: boolean }> {
  if (!isEmailConfigured()) throw new PasswordLinkError("Email isn't configured on this deployment, so the link can't be sent.", 503, "email_not_configured");
  const email = opts.email.trim().toLowerCase();
  const existing = await authUserByEmail(email);
  if (opts.kind === "reset" && !existing) return { sent: false, created: false };

  // An invite creates the login and lasts a day; a recovery link is for one
  // that exists and lasts an hour. Both hand back a one-time token hash.
  const linkType = existing ? "recovery" : "invite";
  const { data: link, error } = await createServiceRoleClient().auth.admin.generateLink({ type: linkType, email });
  if (error || !link?.properties?.hashed_token) {
    console.error("[auth:password-link] generateLink failed", error);
    throw new PasswordLinkError("Couldn't create the link. Try again.", 500);
  }
  const url = new URL("/set-password", opts.origin);
  url.searchParams.set("token_hash", link.properties.hashed_token);
  url.searchParams.set("type", linkType);

  const { subject, html } = buildPasswordLinkEmail({
    kind: existing && opts.kind === "reset" ? "reset" : "invite",
    name: opts.name,
    url: url.toString(),
    invitedByName: opts.invitedByName,
    expiresInHours: linkType === "invite" ? 24 : 1,
  });
  await sendEmail({ to: email, subject, html });
  return { sent: true, created: !existing };
}

export class PasswordLinkError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Where links point: the configured site, else the request's own origin. */
export function linkOrigin(req: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL?.replace(/\/$/, "");
  if (configured) return configured;
  const headers = req.headers;
  const host = headers.get("x-forwarded-host") ?? headers.get("host");
  const proto = headers.get("x-forwarded-proto") ?? (host?.startsWith("localhost") ? "http" : "https");
  return host ? `${proto}://${host}` : new URL(req.url).origin;
}
