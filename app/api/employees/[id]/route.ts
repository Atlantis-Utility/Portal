import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { requireAdmin, requireTeammate, ApiAuthError } from "@/lib/api-auth";
import { getErrorMessage } from "@/lib/utils";
import { recordEvent } from "@/lib/portal-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Removes a person from the administrator's own team.
 *
 * A person who has ever signed in has a user_profiles row pointing at their
 * employees row, and that foreign key refuses the delete, so the browser
 * couldn't do this itself (it failed silently for anyone with a login).
 * Their login stays, so the same email can be added back; without a team
 * row currentCaller() refuses them everywhere. Their extension mapping goes,
 * so the portal phone no longer hands out that extension's SIP password.
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireAdmin();
    const { id } = await params;
    const person = await requireTeammate(actor, { id });
    if (person.email && person.email.toLowerCase() === actor.email.toLowerCase()) {
      return NextResponse.json({ error: "You can't remove yourself." }, { status: 400 });
    }

    const db = createServiceRoleClient();
    const unlink = await db.from("user_profiles").update({ employee_id: null }).eq("employee_id", id);
    if (unlink.error) throw unlink.error;
    if (person.email) {
      const ext = await db.from("phone_extensions").delete().eq("account_id", actor.accountId).eq("email", person.email.toLowerCase());
      if (ext.error) throw ext.error;
    }
    const del = await db.from("employees").delete().eq("account_id", actor.accountId).eq("id", id).select("id");
    if (del.error) throw del.error;
    if (!del.data?.length) return NextResponse.json({ error: "Nobody was removed." }, { status: 404 });
    await recordEvent({
      accountId: actor.accountId,
      kind: "user.removed",
      title: `${person.name || person.email || "A user"} was removed`,
      detail: person.email || null,
      actor: { email: actor.email, name: actor.name },
      href: "/employees",
      meta: { employeeId: id },
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[employees] remove failed", err);
    return NextResponse.json({ error: getErrorMessage(err, "Couldn't remove this person.") }, { status: 500 });
  }
}
