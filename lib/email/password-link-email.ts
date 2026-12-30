import { escapeHtml } from "./escape-html";
import { EMAIL, emailButton, emailHero, emailShell, emailText } from "./theme";

/**
 * "Set your password" / "Reset your password".
 *
 * Sent through Resend rather than Supabase's own mailer: the project uses
 * Supabase's built-in SMTP, which is rate limited to a handful of messages
 * an hour and sends from a supabase.co address. These go from the company's
 * own domain, alongside every other mail the app sends.
 */
export function buildPasswordLinkEmail(opts: {
  /** A brand-new login, or a password reset for one that exists. */
  kind: "invite" | "reset";
  name: string | null;
  url: string;
  /** Who sent the invite, for the "why am I getting this" line. */
  invitedByName?: string | null;
  /** How long the link is good for, in hours. */
  expiresInHours: number;
}): { subject: string; html: string } {
  const isInvite = opts.kind === "invite";
  const name = opts.name ? escapeHtml(opts.name.split(" ")[0]) : null;
  const invitedBy = opts.invitedByName ? escapeHtml(opts.invitedByName) : null;
  const url = escapeHtml(opts.url);

  const subject = isInvite ? "Your Atlantis Utility account" : "Reset your Atlantis Utility password";

  const opening = isInvite
    ? `${invitedBy ? `${invitedBy} has set` : "We've set"} up an account for you on the Atlantis Utility app. Choose a password and you're in.`
    : "Someone asked to reset the password on your Atlantis Utility account. If that was you, choose a new one here.";

  const C = EMAIL;
  const html = emailShell({
    label: isInvite ? "Your account" : "Password reset",
    preheader: isInvite ? "Choose a password to start using the portal." : "Choose a new password for your account.",
    rows: [
      emailHero({ eyebrow: name ? `Hi ${name}` : "Hello", title: isInvite ? "Welcome to Atlantis Utility" : "Reset your password" }),
      emailText([opening]),
      emailButton(url, isInvite ? "Set your password" : "Choose a new password"),
      emailText([
        `This link works once and expires in ${opts.expiresInHours} hour${opts.expiresInHours === 1 ? "" : "s"}.${isInvite ? "" : " If you didn't ask for this, you can ignore this email; nothing changes until the link is used."}`,
        `<span style="font-size:13px;line-height:22px;color:${C.subtle};word-break:break-all;">If the button doesn't work, paste this into your browser:<br>${url}</span>`,
      ]),
    ].join(""),
    footer: "",
  });

  return { subject, html };
}
