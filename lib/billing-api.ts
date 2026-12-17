import "server-only";
import { NextResponse } from "next/server";
import { ApiAuthError, requirePageAccess, type EmployeeActor } from "./api-auth";
import { BillingError } from "./stripe";
import { getErrorMessage } from "./utils";

/** Shared by the /api/billing routes. */

export const BILLING_PAGE = "/billing";

/**
 * Who's asking. Staff = an Atlantis administrator on Atlantis's own account:
 * they bill every client. Anyone else (or staff viewing as a client) sees
 * that client's own invoices.
 */
export async function billingActor(): Promise<{ actor: EmployeeActor; staff: boolean }> {
  const actor = await requirePageAccess(BILLING_PAGE);
  return { actor, staff: actor.isAdmin && actor.accountIsHome && actor.homeAccountId === actor.accountId };
}

export async function requireBillingStaff(): Promise<EmployeeActor> {
  const { actor, staff } = await billingActor();
  if (!staff) throw new ApiAuthError("Only Atlantis administrators can do that.", 403);
  return actor;
}

export function refuse(err: unknown) {
  if (err instanceof ApiAuthError || err instanceof BillingError) return NextResponse.json({ error: err.message }, { status: err.status });
  const message = getErrorMessage(err, "Billing isn't answering.");
  console.error("[billing]", message);
  return NextResponse.json({ error: message }, { status: 500 });
}
