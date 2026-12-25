import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";

/**
 * The AI features, each switched on per account by an administrator in
 * Settings -> AI features. All start off.
 *  - assistant:  the Ask panel (and phone-system plans through it)
 *  - summaries:  a written summary of a call from its transcript
 *  - call_tasks: a follow-up task filed after a call that needs one
 */
export const AI_FEATURES = ["assistant", "summaries", "call_tasks"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

const COLUMN: Record<AiFeature, string> = { assistant: "ai_assistant", summaries: "ai_call_summaries", call_tasks: "ai_call_tasks" };

/** Each feature's switch for the account; `missing` lists any whose column isn't there yet (migration not run). */
export async function aiFeatures(accountId: string): Promise<{ on: Record<AiFeature, boolean>; missing: AiFeature[] }> {
  const { data } = await createServiceRoleClient().from("accounts").select("*").eq("id", accountId).maybeSingle();
  const row = (data ?? {}) as Record<string, unknown>;
  const on = Object.fromEntries(AI_FEATURES.map((f) => [f, row[COLUMN[f]] === true])) as Record<AiFeature, boolean>;
  return { on, missing: data ? AI_FEATURES.filter((f) => !(COLUMN[f] in row)) : [] };
}

export async function featureOn(accountId: string, feature: AiFeature): Promise<boolean> {
  return (await aiFeatures(accountId)).on[feature];
}

export async function setFeature(accountId: string, feature: AiFeature, on: boolean): Promise<string | null> {
  const patch: Record<string, unknown> = { [COLUMN[feature]]: on };
  // Follow-up tasks only look at calls from the moment they're turned on, never the backlog.
  if (feature === "call_tasks" && on) patch.ai_call_tasks_since = new Date().toISOString();
  const { error } = await createServiceRoleClient().from("accounts").update(patch).eq("id", accountId);
  return error ? (new RegExp(COLUMN[feature]).test(error.message) ? "missing" : error.message) : null;
}
