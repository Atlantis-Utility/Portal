import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { coreApi, invalidateRinglogixCache, RingLogixError } from "@/lib/ringlogix";

/**
 * Who a new contact is for. The phone system has no "shared with" on a
 * contact, so the choice decides which contact books it's written into:
 *
 *   personal  the saver's own extension book
 *   selected  a copy in each chosen person's extension book (and the saver's)
 *   company   the company-wide (shared) book, which every phone sees
 */
export type ContactVisibility = "personal" | "selected" | "company";

export interface Colleague {
  email: string;
  name: string;
  extension: string;
}

/** Everyone on the account who has an extension, so has a contact book. */
export async function colleaguesWithBooks(accountId: string): Promise<Colleague[]> {
  const db = createServiceRoleClient();
  const [{ data: ext, error }, { data: emp }] = await Promise.all([
    db.from("phone_extensions").select("email, extension").eq("account_id", accountId),
    db.from("employees").select("email, name").eq("account_id", accountId),
  ]);
  if (error) throw error;
  const names = new Map((emp ?? []).map((e) => [String(e.email ?? "").toLowerCase(), String(e.name ?? "")]));
  return (ext ?? [])
    .map((r) => ({ email: String(r.email).toLowerCase(), extension: String(r.extension), name: names.get(String(r.email).toLowerCase()) || String(r.email) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Writes a contact into the company-wide book. v1 `contact/create` with
 * `shared=yes` is accepted and ignored; v2 `POST /domains/{d}/contacts`
 * does it (verified 2026-12-17 on Atlantis: 200 with the new `unique-id`,
 * read back from the shared book, then deleted with a 202).
 */
export async function createSharedContact(domain: string, f: {
  first_name: string; last_name: string; company?: string; email?: string;
  cell_phone?: string; work_phone?: string; home_phone?: string;
}): Promise<string> {
  const body: Record<string, string> = { "name-first-name": f.first_name, "name-last-name": f.last_name };
  if (f.company) body.company = f.company;
  if (f.email) body.email = f.email;
  if (f.cell_phone) body["phonenumber-cell"] = f.cell_phone;
  if (f.work_phone) body["phonenumber-work"] = f.work_phone;
  if (f.home_phone) body["phonenumber-home"] = f.home_phone;
  const { status, data } = await coreApi("POST", `/domains/${encodeURIComponent(domain)}/contacts`, body);
  invalidateRinglogixCache("rl:contact:");
  if (status !== 200 && status !== 201 && status !== 202) throw new RingLogixError("contact", "create", status, "shared contact");
  return String((data as { "unique-id"?: string } | null)?.["unique-id"] ?? "");
}
