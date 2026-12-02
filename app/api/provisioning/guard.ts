import "server-only";
import { NextResponse } from "next/server";
import { ApiAuthError, requireStaffAdmin } from "@/lib/api-auth";
import { ProvisioningError } from "@/lib/provisioning";
import { RingLogixError } from "@/lib/ringlogix";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getErrorMessage } from "@/lib/utils";

/**
 * Phone setup is Atlantis administrators, from Atlantis's own account.
 *
 * It's where staff set up phones for any customer, so (like the Accounts
 * routes) the phone system it acts on is the account named in the request:
 * the one exception to "the account comes from the session", allowed only
 * because requireStaffAdmin already let the caller act on every account.
 */
export async function requirePhoneSetup(accountId?: string | null) {
  const actor = await requireStaffAdmin();
  if (!actor.accountIsHome) throw new ApiAuthError("Switch back to Atlantis to set up phones.", 403);
  if (!accountId || accountId === actor.accountId) return { ...actor, accountId: actor.accountId, domain: actor.domain, accountName: actor.accountName };
  const { data, error } = await createServiceRoleClient().from("accounts").select("id, name, domain").eq("id", accountId).maybeSingle();
  if (error) throw error;
  if (!data) throw new ProvisioningError("That account doesn't exist.", 404);
  return { ...actor, accountId: String(data.id), domain: String(data.domain), accountName: String(data.name) };
}

/** Every account, Atlantis first, for the phone-system picker. */
export async function accountChoices(): Promise<Array<{ id: string; name: string; isHome: boolean }>> {
  const { data, error } = await createServiceRoleClient().from("accounts").select("id, name, is_home").eq("status", "active").order("name");
  if (error) throw error;
  return (data ?? [])
    .map((a) => ({ id: String(a.id), name: String(a.name), isHome: Boolean(a.is_home) }))
    .sort((a, b) => Number(b.isHome) - Number(a.isHome) || a.name.localeCompare(b.name));
}

export function refuse(err: unknown) {
  if (err instanceof ApiAuthError || err instanceof ProvisioningError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof RingLogixError) {
    console.error("[provisioning]", err.message);
    return NextResponse.json({ error: `RingLogix refused it (${err.status}${err.reason ? `: ${err.reason}` : ""}).` }, { status: 502 });
  }
  const message = getErrorMessage(err, "Something went wrong");
  console.error("[provisioning]", message);
  return NextResponse.json({ error: message }, { status: 500 });
}
