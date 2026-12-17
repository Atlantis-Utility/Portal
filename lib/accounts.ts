import "server-only";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { coreApi } from "@/lib/ringlogix";
import { withCache } from "@/lib/server-cache";
import { exactEmail, type Account } from "@/lib/tenancy";
import { customerName } from "@/lib/customer-name";

/**
 * Customer accounts, for Atlantis staff (the Accounts page). Callers have
 * already passed requireStaffAdmin.
 */

export interface ResellerDomain {
  domain: string;
  /** RingLogix's description: the customer's name. */
  name: string;
  users: number;
}

/**
 * Every domain under our reseller, as RingLogix lists it. Only the domain,
 * its name and its user count are kept: the raw rows also carry each
 * domain's SMTP password, which must never reach a browser.
 */
export function resellerDomains(): Promise<ResellerDomain[]> {
  return withCache("accounts:domains:all", 5 * 60_000, async () => {
    // RingLogix answers 100 domains unless asked for more, without saying it
    // stopped (164 here on 2026-12-01, so the newest customers were
    // missing). Paged with start/limit until a short page.
    const PAGE = 500;
    const data: unknown[] = [];
    for (let start = 0; start < 10_000; start += PAGE) {
      const { status, data: page } = await coreApi("GET", `/domains?start=${start}&limit=${PAGE}`);
      if (status !== 200 || !Array.isArray(page)) throw new Error(`The phone system wouldn't list the customers (${status}).`);
      data.push(...page);
      if (page.length < PAGE) break;
    }
    return (data as Array<{ domain?: unknown; description?: unknown; "count-users-configured"?: unknown }>)
      .map((d) => ({
        domain: String(d.domain ?? ""),
        name: String(d.description ?? "").trim(),
        users: Number(d["count-users-configured"] ?? 0) || 0,
      }))
      .filter((d) => /^[\w.-]{1,64}$/.test(d.domain))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, 30 * 60_000);
}

/**
 * Customers that still have at least one phone number. A terminated customer
 * keeps its domain in RingLogix (nothing on the domain says "terminated":
 * checked 2026-12-17, every field the same on all 164), but its numbers are
 * released, so a domain with none is treated as closed. One reseller-wide
 * call: v2 `/phonenumbers` without a domain lists every customer's numbers.
 */
export function domainsWithNumbers(): Promise<Set<string>> {
  return withCache("accounts:domains:numbered", 30 * 60_000, async () => {
    const PAGE = 1000;
    const seen = new Set<string>();
    for (let start = 0; start < 50_000; start += PAGE) {
      const { status, data } = await coreApi("GET", `/phonenumbers?start=${start}&limit=${PAGE}`);
      if (status !== 200 || !Array.isArray(data)) throw new Error(`The phone system wouldn't list the numbers (${status}).`);
      for (const n of data as Array<{ domain?: unknown }>) if (n.domain) seen.add(String(n.domain));
      if (data.length < PAGE) break;
    }
    return seen;
  }, 6 * 60 * 60_000);
}

export interface AccountSummary extends Account {
  users: number;
  createdAt: string;
}

export async function listAccounts(): Promise<AccountSummary[]> {
  const db = createServiceRoleClient();
  const [{ data: rows, error }, { data: people }] = await Promise.all([
    db.from("accounts").select("id, name, domain, is_home, status, created_at").order("name"),
    db.from("employees").select("account_id"),
  ]);
  if (error) throw error;
  const counts = new Map<string, number>();
  for (const p of people ?? []) counts.set(String(p.account_id), (counts.get(String(p.account_id)) ?? 0) + 1);
  return (rows ?? []).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    domain: String(r.domain),
    isHome: Boolean(r.is_home),
    status: r.status === "suspended" ? "suspended" : "active",
    users: counts.get(r.id as string) ?? 0,
    createdAt: r.created_at as string,
  }));
}

/**
 * Every customer in RingLogix has an account here, without anyone adding
 * it: a domain new since the last look gets one, named as RingLogix names
 * it. An account with nobody on it is harmless - nobody can sign in to it
 * until staff give someone access. Existing accounts (and any rename) are
 * left as they are. If RingLogix can't be read, the accounts we already
 * have are still listed.
 */
export async function syncAccounts(by: string): Promise<void> {
  let domains: ResellerDomain[];
  try {
    domains = await resellerDomains();
  } catch (err) {
    console.warn("[accounts] couldn't read RingLogix's customers:", err instanceof Error ? err.message : err);
    return;
  }
  const db = createServiceRoleClient();
  const { data: have, error } = await db.from("accounts").select("domain");
  if (error) throw error;
  const known = new Set((have ?? []).map((r) => String(r.domain)));
  const missing = domains
    .filter((d) => !known.has(d.domain))
    .map((d) => ({ domain: d.domain, name: customerName(d.name) || `Domain ${d.domain}`, created_by: by }));
  if (missing.length === 0) return;
  const { error: insertError } = await db.from("accounts").upsert(missing, { onConflict: "domain", ignoreDuplicates: true });
  if (insertError) throw insertError;
  console.log(`[accounts] added ${missing.length} customer account(s) from RingLogix`);
}

/** Rename, suspend or resume. The home account can't be suspended. */
export async function updateAccount(id: string, patch: { name?: string; status?: "active" | "suspended" }): Promise<void> {
  const db = createServiceRoleClient();
  const { data: row } = await db.from("accounts").select("is_home").eq("id", id).maybeSingle();
  if (!row) throw new AccountError("No such account.", 404);
  if (row.is_home && patch.status === "suspended") throw new AccountError("Atlantis's own account can't be suspended.", 400);
  const update: Record<string, unknown> = {};
  if (patch.name !== undefined) update.name = patch.name.trim().slice(0, 120) || undefined;
  if (patch.status !== undefined) update.status = patch.status;
  if (Object.keys(update).length === 0) return;
  const { error } = await db.from("accounts").update(update).eq("id", id);
  if (error) throw error;
}

/**
 * Adds someone to a customer's account as its Administrator: every page
 * of a customer account (Atlantis-only ones never apply there), managing
 * their own team from then on. One person, one account: an email already
 * on any account is refused, never moved.
 */
export async function addAccountAdmin(accountId: string, person: { name: string; email: string }): Promise<{ id: string }> {
  const email = person.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new AccountError("Enter an email address.", 400);
  const name = person.name.trim().slice(0, 120);
  if (!name) throw new AccountError("Enter their name.", 400);
  const db = createServiceRoleClient();
  const { data: account } = await db.from("accounts").select("id, is_home").eq("id", accountId).maybeSingle();
  if (!account) throw new AccountError("No such account.", 404);
  const { data: taken } = await db.from("employees").select("account_id").ilike("email", exactEmail(email)).maybeSingle();
  if (taken) {
    throw new AccountError(
      taken.account_id === accountId ? "They're already on this account." : "That email is already on another account. One person can belong to one account.",
      409,
    );
  }
  const id = `emp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const { error } = await db.from("employees").insert({
    id,
    account_id: accountId,
    name,
    email,
    status: "active",
    data: { id, name, email, status: "active", accessRole: "Administrator" },
  });
  if (error) throw error;
  return { id };
}

/** Which customer an Atlantis administrator is looking at; null for Atlantis itself. */
export async function setViewAs(email: string, accountId: string | null): Promise<void> {
  const db = createServiceRoleClient();
  const key = email.toLowerCase();
  if (!accountId) {
    const { error } = await db.from("staff_view_as").delete().eq("email", key);
    if (error) throw error;
    return;
  }
  const { data: account } = await db.from("accounts").select("id, is_home").eq("id", accountId).maybeSingle();
  if (!account) throw new AccountError("No such account.", 404);
  if (account.is_home) {
    await db.from("staff_view_as").delete().eq("email", key);
    return;
  }
  const { error } = await db
    .from("staff_view_as")
    .upsert({ email: key, account_id: accountId, updated_at: new Date().toISOString() }, { onConflict: "email" });
  if (error) throw error;
}

export class AccountError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}
