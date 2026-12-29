import type { Caller } from "@/lib/tenancy";

/**
 * Who the assistant is talking to, and what it may therefore reach.
 *
 * One deployment serves Atlantis and 163 customer accounts. The thing
 * standing between them used to be a `staff?: boolean` on each tool, which
 * made the default open: a tool added without the flag was reachable by
 * every customer, and nothing failed or warned. This file inverts that.
 *
 * `CUSTOMER_TOOLS` is an allowlist. A tool is internal until somebody puts
 * its name in that set on purpose, having decided a customer may use it on
 * their own account. Forgetting is now the safe direction.
 */
export type Audience = "internal" | "customer";

/**
 * Internal means an Atlantis person working on Atlantis.
 *
 * Both halves matter. `home.isHome` is who they are; `account.isHome` is who
 * they are acting as. An administrator viewing a customer's account gets the
 * customer assistant, because while they are in there they are looking at
 * one account's data and should not have our cross-customer tools in reach.
 *
 * Note there is no `isAdmin` here, deliberately. Every Atlantis employee
 * gets our assistant - the job of a role is to gate the few tools that
 * change a customer's live system, not to decide which assistant you get.
 */
export function audienceOf(me: Caller): Audience {
  return me.home.isHome && me.account.isHome ? "internal" : "customer";
}

/**
 * What a customer may use, by name.
 *
 * Every one of these is scoped to the caller's own account by the tool
 * itself - `me.account.id` on a database read, the caller's own session on
 * an API read. This set is the second lock, not the only one.
 */
export const CUSTOMER_TOOLS: ReadonlySet<string> = new Set([
  "search_tasks",
  "list_team",
  "calendar",
  "search_contacts",
  "search_messages",
  "read_conversation",
  "recent_calls",
  "search_invoices",
  "propose_task",
  "propose_task_update",
  "propose_meeting",
  "propose_text",
  "propose_contact",
]);

/**
 * Tools an Atlantis person needs a role for, beyond being internal.
 *
 * Only changes to a customer's live phone system are here. Reading one is
 * not restricted: anybody answering a support call needs to see how the
 * system is set up, and refusing them that would just send them to somebody
 * who can look it up for them.
 */
export const ADMIN_ONLY_TOOLS: ReadonlySet<string> = new Set([
  "propose_phone_change",
]);

/** Whether this caller may reach this tool at all. */
export function inReach(name: string, audience: Audience, isAdmin: boolean): boolean {
  if (audience === "customer") return CUSTOMER_TOOLS.has(name);
  return !ADMIN_ONLY_TOOLS.has(name) || isAdmin;
}
