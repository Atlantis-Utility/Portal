import "server-only";
import { aiAbilitiesOf } from "@/lib/ai/abilities";
import { cache } from "react";
import { headers } from "next/headers";
import { serviceTokenOk } from "@/lib/service-token";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";
import { ApiAuthError } from "@/lib/api-error";

/**
 * Which account - and so which RingLogix domain - a request acts on.
 *
 * THE rule of the customer portal (docs/PORTAL-PLAN.md): the account comes
 * from the signed-in person, never from the browser. A customer user's
 * account is the one their employee row belongs to. An Atlantis
 * administrator's is the customer they've chosen to view (staff_view_as,
 * written only by a staff-only route), else Atlantis's own. Nothing a
 * request sends decides it, so editing a request can't reach another
 * customer's data.
 *
 * erp_current_account() in supabase/migration-accounts.sql answers the same
 * question for the database with the same rule, so RLS and the API agree.
 *
 * Every RingLogix call, table read and cache key in a request goes through
 * this. `ourDomain()` is only for the token and seeding the home account;
 * scripts/check-tenancy.mjs fails the lint if it shows up anywhere else.
 */

export interface Account {
  id: string;
  name: string;
  domain: string;
  isHome: boolean;
  status: "active" | "suspended";
}

export interface Caller {
  uid: string;
  email: string;
  employeeId: string;
  name: string;
  /** employees.data: access role, page grants, options. */
  record: { accessRole?: string; access?: string[]; pageOptions?: string[] } & Record<string, unknown>;
  /** An Administrator of the account they belong to. */
  isAdmin: boolean;
  /** The account they belong to. */
  home: Account;
  /** The account this request acts on: `home`, or the customer an Atlantis administrator is viewing. */
  account: Account;
  viewingAs: boolean;
}

/** An email for an ilike match: no wildcards, so "a_b@x" can't match "axb@x". */
export function exactEmail(email: string): string {
  return email.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function toAccount(row: { id: string; name: string; domain: string; is_home: boolean; status: string }): Account {
  return { id: row.id, name: row.name, domain: String(row.domain), isHome: !!row.is_home, status: row.status === "suspended" ? "suspended" : "active" };
}

const ACCOUNT_COLUMNS = "id, name, domain, is_home, status";

/**
 * The ERP calling server to server (lib/service-token.ts): the Atlantis
 * administrator it names in x-acting-as, on their own account. Anyone else,
 * or a wrong token, is refused outright rather than falling through to a
 * cookie check. Null when the request isn't a service call.
 */
async function serviceCaller(): Promise<Caller | null> {
  let h: Headers;
  try { h = await headers(); } catch { return null; }
  const actingAs = (h.get("x-acting-as") ?? "").trim().toLowerCase();
  if (!actingAs) return null;
  if (!serviceTokenOk(h.get("authorization"))) throw new ApiAuthError("Not allowed", 401);
  const db = createServiceRoleClient();
  const { data: emp } = await db.from("employees").select("id, name, data, account_id").ilike("email", exactEmail(actingAs)).maybeSingle();
  const record = ((emp?.data ?? {}) as Caller["record"]);
  if (!emp?.account_id || record.accessRole !== "Administrator") throw new ApiAuthError("Only Atlantis administrators can be acted for.", 403);
  // The ERP sends what its own profile of the person lets the assistant do
  // (x-ai-access). It can only narrow what the portal's record allows.
  const erpAi = h.get("x-ai-access");
  if (erpAi !== null) {
    const allowed = new Set(erpAi.split(",").map((k) => k.trim()));
    record.aiAccess = aiAbilitiesOf(record.aiAccess).filter((k) => allowed.has(k));
  }
  const { data: row } = await db.from("accounts").select(ACCOUNT_COLUMNS).eq("id", String(emp.account_id)).maybeSingle();
  if (!row?.is_home) throw new ApiAuthError("Only Atlantis administrators can be acted for.", 403);
  const home = toAccount(row);
  return { uid: `service:${actingAs}`, email: actingAs, employeeId: String(emp.id), name: String(emp.name ?? actingAs), record, isAdmin: true, home, account: home, viewingAs: false };
}

/**
 * The signed-in person and the account the request acts on. Once per
 * request (React cache), read with the service key so the answer never
 * depends on what the caller is allowed to see.
 */
export const currentCaller = cache(async (): Promise<Caller> => {
  const service = await serviceCaller();
  if (service) return service;
  const supabase = await createClient();
  const { data: { user }, error } = await supabase.auth.getUser();
  if (error || !user) throw new ApiAuthError("Missing or invalid session", 401);
  // Somebody signed in with a password an administrator set gets nothing
  // until they've chosen their own (app/api/auth/my-password doesn't come
  // through here). AuthGuard holds the screen too.
  if (user.app_metadata?.must_change_password) throw new ApiAuthError("Choose a new password first.", 403);

  const email = (user.email ?? "").trim().toLowerCase();
  if (!email) throw new ApiAuthError("That account has no email address", 403);

  const db = createServiceRoleClient();
  // The person and any account they're viewing as don't depend on each
  // other: asked at once (each one is a round trip to the database).
  const [{ data: employee, error: empError }, { data: view }] = await Promise.all([
    db.from("employees").select("id, name, data, account_id").ilike("email", exactEmail(email)).maybeSingle(),
    db.from("staff_view_as").select("account_id").eq("email", email).maybeSingle(),
  ]);
  if (empError) throw new ApiAuthError("Couldn't check who you are. Try again.", 503);
  if (!employee) throw new ApiAuthError("That account isn't on the team list", 403);
  const emp = employee as { id: string; name: string; data: Caller["record"] | null; account_id: string | null };
  if (!emp.account_id) throw new ApiAuthError("Your login isn't linked to an account yet. Run supabase/migration-accounts.sql.", 503);

  // Their account, and the one they're viewing, in one query.
  const viewId = view?.account_id && view.account_id !== emp.account_id ? String(view.account_id) : null;
  const { data: accountRows } = await db.from("accounts").select(ACCOUNT_COLUMNS).in("id", viewId ? [emp.account_id, viewId] : [emp.account_id]);
  const homeRow = (accountRows ?? []).find((r) => r.id === emp.account_id);
  if (!homeRow) throw new ApiAuthError("Your account no longer exists.", 403);
  const home = toAccount(homeRow);
  const record = (emp.data ?? {}) as Caller["record"];
  const isAdmin = record.accessRole === "Administrator";

  // Viewing as a customer is for Atlantis administrators only; anyone
  // else's staff_view_as row (which they can't write anyway) is ignored.
  let account = home;
  if (home.isHome && isAdmin && viewId) {
    const viewed = (accountRows ?? []).find((r) => r.id === viewId);
    if (viewed) account = toAccount(viewed);
  }
  // A suspended customer can't use the portal; Atlantis staff can still look.
  if (!home.isHome && home.status === "suspended") throw new ApiAuthError("This account has been suspended. Contact Atlantis Utility.", 403);

  return { uid: user.id, email, employeeId: emp.id, name: emp.name, record, isAdmin, home, account, viewingAs: account.id !== home.id };
});

/** The RingLogix domain this request acts on. */
export async function tenantDomain(): Promise<string> {
  return (await currentCaller()).account.domain;
}

/** The account this request acts on. */
export async function tenantAccount(): Promise<Account> {
  return (await currentCaller()).account;
}

/** An account by id, for background jobs that carry one on their row. */
export async function accountById(id: string): Promise<Account | null> {
  const { data } = await createServiceRoleClient().from("accounts").select(ACCOUNT_COLUMNS).eq("id", id).maybeSingle();
  return data ? toAccount(data) : null;
}

/** Every account, keyed by id: for timers that work through all of them. */
export async function allAccounts(): Promise<Map<string, Account>> {
  const { data } = await createServiceRoleClient().from("accounts").select(ACCOUNT_COLUMNS);
  return new Map((data ?? []).map((r) => [r.id as string, toAccount(r)]));
}
