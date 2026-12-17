import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { requireAdmin, requireTeammate, ApiAuthError } from "@/lib/api-auth";
import { isEmailConfigured } from "@/lib/email/resend";
import { exactEmail } from "@/lib/tenancy";
import { linkOrigin, PasswordLinkError, sendPasswordLink } from "@/lib/password-link";
import { recordEvent } from "@/lib/portal-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Sends someone a link to set or reset their password.
 *
 * Two callers, one route:
 *   invite  an administrator setting up a login for someone on their own
 *           team (a customer's administrator can only invite their own
 *           people; Atlantis's, Atlantis's)
 *   reset   the "Forgot password?" link on the sign-in page, unauthenticated
 *           by nature
 *
 * The sending itself is lib/password-link.ts.
 */

/** A reset can only be asked for on behalf of somebody on some team. */
async function personFor(email: string) {
  const { data } = await createServiceRoleClient().from("employees").select("id, name, email").ilike("email", exactEmail(email)).maybeSingle();
  return data as { id: string; name: string; email: string } | null;
}

export async function POST(req: Request) {
  let kind: "invite" | "reset" = "reset";
  try {
    const body = (await req.json()) as { email?: string; kind?: "invite" | "reset" };
    kind = body.kind === "invite" ? "invite" : "reset";
    const email = (body.email ?? "").trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+$/.test(email)) {
      return NextResponse.json({ error: "Enter an email address" }, { status: 400 });
    }

    const inviter = kind === "invite" ? await requireAdmin() : null;

    // Before any lookup, so "email isn't set up" answers the same for every
    // address and can't be used to tell who has an account.
    if (!isEmailConfigured()) {
      return NextResponse.json(
        { error: "Email isn't configured on this deployment, so the link can't be sent.", code: "email_not_configured" },
        { status: 503 },
      );
    }

    // An invite goes only to someone on the inviting administrator's own team.
    const person = inviter ? await requireTeammate(inviter, { email }).catch(() => null) : await personFor(email);
    if (kind === "invite" && !person) {
      return NextResponse.json(
        { error: "That address isn't on your Users page. Add them there first, then send the invite." },
        { status: 400 },
      );
    }
    // A reset for an address nobody has is answered the same way as one
    // somebody does: an endpoint that says "no such account" lists your
    // people for anyone who asks.
    if (kind === "reset" && !person) return NextResponse.json({ ok: true });

    const result = await sendPasswordLink({
      email,
      name: person?.name ?? null,
      kind,
      invitedByName: inviter?.email ?? null,
      origin: linkOrigin(req),
    });
    if (inviter && person) {
      await recordEvent({
        accountId: inviter.accountId,
        kind: "user.invited",
        title: `${person.name || email} was invited to the portal`,
        detail: email,
        actor: { email: inviter.email, name: inviter.name },
        href: "/employees",
      });
    }
    return NextResponse.json({ ok: true, created: result.created });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[auth:password-link]", err);
    // A reset must not become a way to probe for accounts, so even a failure
    // reads the same from outside.
    if (kind === "reset") return NextResponse.json({ ok: true });
    if (err instanceof PasswordLinkError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    return NextResponse.json({ error: "Couldn't send the link" }, { status: 500 });
  }
}
