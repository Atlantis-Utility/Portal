import { createServiceRoleClient } from "@/lib/supabase/server";
import { getContacts } from "@/lib/ringlogix";

/**
 * What the portal knows about a contact that the phone system doesn't keep:
 * the avatar picked for it and where it came from. Rows live on
 * contact_notes, keyed by account and "<book>:<contact id>"
 * (supabase/migration-contact-meta.sql).
 */

export type ContactSource = "portal" | "google" | "phone";

export interface ContactMeta {
  avatar: string;
  source: ContactSource;
  /** Who added it in the portal, or which Google account it syncs from. */
  by: string;
  at: string | null;
}

export const contactKey = (book: string, id: string) => `${!book || book === "*" ? "*" : book}:${id}`;

/** Pages past PostgREST's silent 1000-row cap. `q` builds the query for a range. */
async function selectAll<T>(q: () => { range: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string } | null }> }): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await q().range(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

const missing = (m: string) => /contact_notes|avatar|source/.test(m) && /does not exist|schema cache|column/.test(m);

/**
 * Every contact's avatar and source on the account, by key, plus the
 * Google-synced names (book + name -> Google account) the page matches
 * against, since a synced contact is written by name, not id.
 */
export async function loadContactMeta(accountId: string): Promise<{
  meta: Record<string, Partial<ContactMeta>>;
  google: Array<{ book: string; first: string; last: string; account: string }>;
  setup?: string;
}> {
  const db = createServiceRoleClient();
  const meta: Record<string, Partial<ContactMeta>> = {};
  let setup: string | undefined;
  try {
    const rows = await selectAll<{ contact_key: string; avatar: string; source: string; source_by: string; source_at: string | null }>(
      () => db.from("contact_notes").select("contact_key, avatar, source, source_by, source_at").eq("account_id", accountId),
    );
    for (const r of rows) {
      meta[r.contact_key] = {
        avatar: r.avatar || "",
        ...(r.source ? { source: r.source as ContactSource, by: r.source_by, at: r.source_at } : {}),
      };
    }
  } catch (err) {
    if (missing(String((err as Error)?.message))) setup = "Run supabase/migration-contact-meta.sql to keep avatars and sources on contacts.";
    else throw err;
  }

  const google: Array<{ book: string; first: string; last: string; account: string }> = [];
  try {
    const links = await selectAll<{ owner_email: string; google_email: string }>(
      () => db.from("google_contact_links").select("owner_email, google_email").eq("account_id", accountId),
    );
    const accountOf = new Map(links.map((l) => [l.owner_email, l.google_email || l.owner_email]));
    if (links.length) {
      const rows = await selectAll<{ owner_email: string; rl_extension: string; rl_first: string; rl_last: string }>(
        () => db.from("google_contacts").select("owner_email, rl_extension, rl_first, rl_last")
          .eq("account_id", accountId).eq("state", "synced").eq("deleted", false),
      );
      for (const r of rows) {
        if (!r.rl_extension) continue;
        google.push({ book: r.rl_extension, first: r.rl_first, last: r.rl_last, account: accountOf.get(r.owner_email) ?? "" });
      }
    }
  } catch { /* no Google sync tables yet: nothing is from Google */ }

  return { meta, google, setup };
}

/**
 * Marks a contact the portal just added. The phone system's create answers
 * without the new contact's id, so the book is read back and the contact
 * found by name (names are unique within a book: contact/create matches on
 * them). Best-effort: a contact is never refused over its label.
 */
export async function recordPortalContact(opts: {
  accountId: string; domain: string; book: string; first: string; last: string; by: string;
}): Promise<void> {
  try {
    const norm = (s: unknown) => String(s ?? "").trim().toLowerCase();
    const rows = ((await getContacts(opts.domain, opts.book).catch(() => [])) ?? []) as Array<Record<string, unknown>>;
    const hit = rows.find((c) => norm(c.first_name) === norm(opts.first) && norm(c.last_name) === norm(opts.last) && !c.shared);
    const id = String(hit?.contact_id ?? "");
    if (!id) return;
    await createServiceRoleClient().from("contact_notes").upsert(
      { account_id: opts.accountId, contact_key: contactKey(opts.book, id), source: "portal", source_by: opts.by, source_at: new Date().toISOString() },
      { onConflict: "account_id,contact_key" },
    );
  } catch (err) {
    console.warn("[contacts] couldn't record where a contact came from:", (err as Error)?.message);
  }
}

/** Saves (or clears, with "") the avatar picked for a contact. */
export async function setContactAvatar(accountId: string, key: string, avatar: string, by: string) {
  const { error } = await createServiceRoleClient().from("contact_notes").upsert(
    { account_id: accountId, contact_key: key, avatar, updated_by: by, updated_at: new Date().toISOString() },
    { onConflict: "account_id,contact_key" },
  );
  if (error) {
    if (missing(error.message)) return { setup: "Avatars on contacts aren't switched on yet: run supabase/migration-contact-meta.sql." };
    throw error;
  }
  return {};
}
