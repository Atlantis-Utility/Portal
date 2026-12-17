import "server-only";
import { createClient, createServiceRoleClient } from "@/lib/supabase/server";

/**
 * Which Microsoft account belongs to which portal login.
 *
 * Teams reads chats with the Microsoft refresh token in the browser's
 * cookie, so before showing any, it must know that token is the signed-in
 * person's own (not left behind on a shared computer by somebody else).
 * Comparing emails isn't enough: a portal email and a Microsoft sign-in
 * name often differ (aliases, renamed mailboxes). So whenever a person
 * connects Microsoft while signed in here, or signs in WITH Microsoft, the
 * account's object id is recorded on their login (`app_metadata.ms_oid`,
 * which only the server can write), and Teams checks against that.
 */

export async function linkMicrosoft(uid: string, oid: string): Promise<void> {
  if (!uid || !oid) return;
  const admin = createServiceRoleClient();
  const { data, error } = await admin.auth.admin.getUserById(uid);
  if (error || !data.user) return;
  if (data.user.app_metadata?.ms_oid === oid) return;
  const { error: upd } = await admin.auth.admin.updateUserById(uid, { app_metadata: { ...data.user.app_metadata, ms_oid: oid } });
  if (upd) console.error("[microsoft] couldn't record the linked account", upd.message);
}

/** The signed-in login: its id and the Microsoft account linked to it, if any. */
export async function currentLogin(): Promise<{ uid: string; msOid: string } | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  return { uid: data.user.id, msOid: String(data.user.app_metadata?.ms_oid ?? "") };
}
