import { defaultPageOptions, hasPageOption } from "./page-options";
import { currentCaller } from "./tenancy";

/**
 * Does the caller hold this page option? (lib/page-options.ts)
 *
 * A hidden table column is not a permission — the response still carried the
 * numbers, and anyone could read them off the network tab or curl the route
 * with their own cookie. So the routes that serve money strip it here
 * instead, and the UI gating is only there to avoid showing an empty column.
 *
 * Resolved the same way as requireAdmin (lib/tenancy.ts currentCaller): the
 * employee row found by email. There is no user_profiles fallback any more;
 * that row is writable by its owner.
 *
 * An administrator holds every option until somebody records otherwise on
 * their row - and then the row wins, so an administrator who turned their
 * own billing off is served the same data as the people they turned it off
 * for. A permission you can't test on yourself isn't one you can trust.
 *
 * Fails closed. No session, no employee, a table that won't answer — all of
 * them mean "not granted", because the cost of being wrong here is handing
 * somebody the balances.
 */
export async function callerHasPageOption(key: string): Promise<boolean> {
  try {
    const c = await currentCaller();
    return hasPageOption(key, { pageOptions: c.record.pageOptions ?? defaultPageOptions(c.isAdmin) });
  } catch (err) {
    console.warn("[page-options] couldn't resolve", key, err);
    return false;
  }
}
