import { createServiceRoleClient } from "./supabase/server";
import { PAGE_OPTIONS, defaultPageOptions } from "./page-options";
import { hasPageAccess, STAFF_ONLY_PAGES } from "./nav-pages";
import { ApiAuthError } from "./api-error";
import { currentCaller, exactEmail, type Caller } from "./tenancy";

export { ApiAuthError };

/**
 * Who may call an API route. Everything here starts from currentCaller()
 * (lib/tenancy.ts): the signed-in person, their employee row, and the
 * account the request acts on. Read with the service key, so the answer
 * never depends on what the caller is allowed to see.
 *
 * "Administrator" is the access role on the employee record, the one the
 * Employees page sets, and means an administrator of THEIR OWN account. A
 * customer's administrator runs their team; only an administrator of the
 * home account (Atlantis) is staff (requireStaffAdmin). There is no
 * fallback to user_profiles.is_admin any more: that row is writable by its
 * owner, so trusting it let anyone make themselves an administrator.
 */

export interface EmployeeActor {
  uid: string;
  email: string;
  employeeId: string;
  name: string;
  /** The account the request acts on (the viewed customer, for staff viewing one). */
  accountId: string;
  /** That account's RingLogix domain. */
  domain: string;
  accountName: string;
  /** The account acted on is Atlantis's own. */
  accountIsHome: boolean;
  /** The account the person belongs to. */
  homeAccountId: string;
  /** An Administrator of their own account. */
  isAdmin: boolean;
  /** An Atlantis administrator looking at a customer's account. */
  viewingAs: boolean;
}

export type AdminActor = EmployeeActor;

function actorOf(c: Caller): EmployeeActor {
  return {
    uid: c.uid,
    email: c.email,
    employeeId: c.employeeId,
    name: c.name,
    accountId: c.account.id,
    domain: c.account.domain,
    accountName: c.account.name,
    accountIsHome: c.account.isHome,
    homeAccountId: c.home.id,
    isAdmin: c.isAdmin,
    viewingAs: c.viewingAs,
  };
}

/**
 * An Administrator on Atlantis's own team holds every page and every page
 * option, whatever their saved list says (a new page needs no ticking for
 * them). Customers' administrators go by their lists.
 */
export function pageAccessOf(c: Caller): { access: string[] | undefined; options: string[] } {
  if (c.isAdmin && c.home.isHome) return { access: undefined, options: defaultPageOptions(true) };
  return {
    access: c.record.access ?? (c.isAdmin ? undefined : []),
    options: c.record.pageOptions ?? defaultPageOptions(c.isAdmin),
  };
}

/** Signed in and on some account's team list. */
export async function requireEmployee(): Promise<EmployeeActor> {
  return actorOf(await currentCaller());
}

/** An Administrator of their own account (or Atlantis staff viewing one). */
export async function requireAdmin(): Promise<AdminActor> {
  const c = await currentCaller();
  if (!c.isAdmin) throw new ApiAuthError("Admin access required", 403);
  return actorOf(c);
}

/** An Administrator on Atlantis's own account: accounts, viewing as a customer. */
export async function requireStaffAdmin(): Promise<AdminActor> {
  const c = await currentCaller();
  if (!c.isAdmin || !c.home.isHome) throw new ApiAuthError("Atlantis administrators only", 403);
  return actorOf(c);
}

/**
 * Holds a page - the same rule AuthGuard applies to the page itself,
 * enforced again on its API.
 */
export async function requirePageAccess(href: string): Promise<EmployeeActor> {
  const c = await currentCaller();
  if (STAFF_ONLY_PAGES.some((p) => href === p || href.startsWith(`${p}/`)) && !(c.home.isHome && c.account.isHome)) {
    throw new ApiAuthError("You don't have access to this page.", 403);
  }
  const { access } = pageAccessOf(c);
  if (!hasPageAccess(href, access)) throw new ApiAuthError("You don't have access to this page.", 403);
  return actorOf(c);
}

/**
 * Holds the page an option belongs to and the option itself
 * (lib/page-options.ts). A saved list decides; with none saved, an
 * administrator holds every option and anyone else holds none - the same
 * reading as auth-context.tsx, so the server and the UI agree.
 */
export async function requirePageOption(key: string): Promise<EmployeeActor> {
  const c = await currentCaller();
  const option = PAGE_OPTIONS.find((o) => o.key === key);
  if (!option) throw new ApiAuthError("Unknown permission", 500);
  const { access, options } = pageAccessOf(c);
  if (!hasPageAccess(option.page, access) || !options.includes(key)) {
    throw new ApiAuthError(`You need the "${option.label}" permission for this.`, 403);
  }
  return actorOf(c);
}

/**
 * An employee row the caller's account owns, by id or email - for every
 * route that manages a person. Another account's person answers 404, the
 * same as one that doesn't exist, so ids can't be probed.
 */
export async function requireTeammate(
  actor: EmployeeActor,
  by: { id?: string; email?: string },
): Promise<{ id: string; name: string; email: string; data: Record<string, unknown> }> {
  const db = createServiceRoleClient();
  let q = db.from("employees").select("id, name, email, data").eq("account_id", actor.accountId);
  if (by.id) q = q.eq("id", by.id);
  else if (by.email) q = q.ilike("email", exactEmail(by.email.trim()));
  else throw new ApiAuthError("Nobody named", 400);
  const { data } = await q.maybeSingle();
  if (!data) throw new ApiAuthError("No such person on your team", 404);
  return data as { id: string; name: string; email: string; data: Record<string, unknown> };
}
