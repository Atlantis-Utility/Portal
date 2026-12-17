import { NextResponse, type NextRequest } from "next/server";
import { requireStaffAdmin } from "@/lib/api-auth";
import { addAccountAdmin, updateAccount } from "@/lib/accounts";
import { linkOrigin, PasswordLinkError, sendPasswordLink } from "@/lib/password-link";
import { refuse } from "@/lib/accounts-api";
import { recordEvent } from "@/lib/portal-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * One account, by `do`:
 *   rename      { name }
 *   suspend / resume
 *   invite_admin { name, email } - adds their administrator and emails the invite
 */
export async function PATCH(req: NextRequest, { params }: Ctx) {
  try {
    const actor = await requireStaffAdmin();
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as { do?: string; name?: string; email?: string };

    switch (body.do) {
      case "rename": {
        const name = String(body.name ?? "");
        await updateAccount(id, { name });
        await recordEvent({ accountId: id, kind: "account.renamed", title: `Account renamed to ${name.trim()}`, actor: { email: actor.email, name: actor.name }, href: "/accounts" });
        return NextResponse.json({ ok: true });
      }
      case "suspend":
      case "resume":
        await updateAccount(id, { status: body.do === "suspend" ? "suspended" : "active" });
        console.log(`[accounts] ${actor.email} ${body.do}d ${id}`);
        await recordEvent({
          accountId: id,
          kind: body.do === "suspend" ? "account.suspended" : "account.resumed",
          title: body.do === "suspend" ? "Portal access was suspended" : "Portal access was resumed",
          detail: body.do === "suspend" ? "Nobody on this account can sign in until it's resumed." : "People on this account can sign in again.",
          actor: { email: actor.email, name: actor.name },
          href: "/accounts",
        });
        return NextResponse.json({ ok: true });
      case "invite_admin": {
        const name = String(body.name ?? "");
        const email = String(body.email ?? "").trim().toLowerCase();
        await addAccountAdmin(id, { name, email });
        console.log(`[accounts] ${actor.email} added ${email} as administrator of ${id}`);
        await recordEvent({ accountId: id, kind: "account.admin_added", title: `${name || email} was given portal access as an Administrator`, detail: email, actor: { email: actor.email, name: actor.name }, href: "/accounts" });
        // The person exists either way; a mail that can't go out is said
        // so, and the invite can be resent from the account's Users page.
        try {
          await sendPasswordLink({ email, name, kind: "invite", invitedByName: actor.name || actor.email, origin: linkOrigin(req) });
          return NextResponse.json({ ok: true, invited: true });
        } catch (err) {
          const why = err instanceof PasswordLinkError ? err.message : "The invite email couldn't be sent.";
          return NextResponse.json({ ok: true, invited: false, warning: why });
        }
      }
      default:
        return NextResponse.json({ error: "Unknown change." }, { status: 400 });
    }
  } catch (err) {
    return refuse(err);
  }
}
