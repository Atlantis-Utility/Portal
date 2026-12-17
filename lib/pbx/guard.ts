import "server-only";
import { NextResponse } from "next/server";
import { ApiAuthError, requireStaffAdmin } from "@/lib/api-auth";
import { ProvisioningError } from "@/lib/provisioning";
import { RingLogixError } from "@/lib/ringlogix";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getErrorMessage } from "@/lib/utils";

/**
 * The Phone system area (and Phone setup) is Atlantis administrators, from
 * Atlantis's own account, acting on any customer's phone system.
 *
 * So, like the Accounts routes, the phone system a request acts on is the
 * account it names: the one exception to "the account comes from the
 * session", allowed only because requireStaffAdmin already let the caller
 * act on every account. Every /api/pbx and /api/provisioning route goes
 * through here.
 */
export interface SystemCtx {
  accountId: string;
  accountName: string;
  domain: string;
  /** The staff member, for the change log. */
  by: string;
  /** Log every write made with this context as this instead (an undo logs as "undo:<id>"). */
  logAs?: { action: string; summary: string };
}

export class PbxError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = "PbxError";
  }
}

export async function requireSystem(accountId?: string | null): Promise<SystemCtx> {
  const actor = await requireStaffAdmin();
  if (!actor.accountIsHome) throw new ApiAuthError("Switch back to Atlantis to manage phone systems.", 403);
  if (!accountId || accountId === actor.accountId) {
    return { accountId: actor.accountId, accountName: actor.accountName, domain: actor.domain, by: actor.email };
  }
  const { data, error } = await createServiceRoleClient().from("accounts").select("id, name, domain").eq("id", accountId).maybeSingle();
  if (error) throw error;
  if (!data) throw new PbxError("That account doesn't exist.", 404);
  return { accountId: String(data.id), accountName: String(data.name), domain: String(data.domain), by: actor.email };
}

/** Every active account, Atlantis first, for the phone-system picker. */
export async function accountChoices(): Promise<Array<{ id: string; name: string; isHome: boolean; domain: string }>> {
  const { data, error } = await createServiceRoleClient().from("accounts").select("id, name, is_home, domain").eq("status", "active").order("name");
  if (error) throw error;
  return (data ?? [])
    .map((a) => ({ id: String(a.id), name: String(a.name), isHome: Boolean(a.is_home), domain: String(a.domain) }))
    .sort((a, b) => Number(b.isHome) - Number(a.isHome) || a.name.localeCompare(b.name));
}

/** The answer for a failed phone-system request. */
export function refuse(err: unknown) {
  if (err instanceof ApiAuthError || err instanceof ProvisioningError || err instanceof PbxError) {
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  if (err instanceof RingLogixError) {
    console.error("[pbx]", err.message);
    return NextResponse.json({ error: `The phone system refused it (${err.status}${err.reason ? `: ${err.reason}` : ""}).` }, { status: 502 });
  }
  const message = getErrorMessage(err, "Something went wrong");
  console.error("[pbx]", message);
  return NextResponse.json({ error: message }, { status: 500 });
}
