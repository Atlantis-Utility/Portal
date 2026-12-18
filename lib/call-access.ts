import "server-only";
import { ApiAuthError, requireEmployee, requirePageAccess, pageAccessOf, type EmployeeActor } from "@/lib/api-auth";
import { hasPageOption } from "@/lib/page-options";
import { currentCaller } from "@/lib/tenancy";
import { extensionFor } from "@/lib/phone";

/** The page option that opens every extension's calls (lib/page-options.ts). */
export const ALL_CALLS_OPTION = "calls.everyone";

/**
 * Does the caller see every extension's calls, voicemail and live calls?
 * Administrators always do; anyone else only with the "See every extension
 * and live calls" permission (and the Activity page). Fails closed.
 */
export async function callerSeesAllCalls(): Promise<boolean> {
  try {
    const c = await currentCaller();
    if (c.isAdmin) return true;
    return hasPageOption(ALL_CALLS_OPTION, { pageOptions: pageAccessOf(c).options });
  } catch {
    return false;
  }
}

/**
 * Who may open a call's recording and transcript: someone who sees every
 * extension's calls, or the person whose own extension was on the call
 * (Activity limited to their own, and the phone's Recents).
 */
export async function requireCallAccess(extensions: string[]): Promise<EmployeeActor> {
  const actor = await requireEmployee();
  if (await callerSeesAllCalls()) {
    try { return await requirePageAccess("/inbox"); } catch { /* falls through to their own */ }
  }
  const mine = await extensionFor(actor.accountId, actor.email);
  if (mine && extensions.includes(mine)) return actor;
  throw new ApiAuthError("You can only open calls on your own extension.", 403);
}
