import "server-only";
import { timingSafeEqual } from "node:crypto";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { ApiAuthError } from "@/lib/api-auth";
import { PbxError, type SystemCtx } from "./guard";

/**
 * The ERP's door into the phone-system assistant (app/api/service/pbx/*).
 *
 * The ERP has its own logins, so it calls the portal server to server with
 * PBX_SERVICE_TOKEN (32 characters at least, the same value in both apps'
 * settings) and names the person it acts for in x-acting-as. That person must
 * be an Atlantis administrator here too: the ERP can't act for anyone the
 * portal wouldn't let in itself, and every change is logged under their name.
 * Without a token configured the door is shut.
 */
const token = () => (process.env.PBX_SERVICE_TOKEN ?? "").trim();

function tokenOk(req: Request): boolean {
  const want = token();
  if (want.length < 32) return false;
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const a = Buffer.from(given), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The staff member the ERP acts for, checked as an Atlantis administrator. */
export async function requireServiceStaff(req: Request): Promise<{ email: string; name: string }> {
  if (token().length < 32) throw new ApiAuthError("The ERP connection isn't switched on (PBX_SERVICE_TOKEN).", 503);
  if (!tokenOk(req)) throw new ApiAuthError("Not allowed", 401);
  const email = (req.headers.get("x-acting-as") ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+$/.test(email)) throw new ApiAuthError("Who is this for?", 400);
  const db = createServiceRoleClient();
  const { data: emp } = await db.from("employees").select("name, data, account_id").ilike("email", email.replace(/[\\%_]/g, (c) => `\\${c}`)).maybeSingle();
  const role = (emp?.data as { accessRole?: string } | null)?.accessRole;
  if (!emp || role !== "Administrator") throw new ApiAuthError("Only Atlantis administrators can use the phone-system assistant.", 403);
  const { data: acct } = await db.from("accounts").select("is_home").eq("id", String(emp.account_id)).maybeSingle();
  if (!acct?.is_home) throw new ApiAuthError("Only Atlantis administrators can use the phone-system assistant.", 403);
  return { email, name: String(emp.name ?? email) };
}

/** The customer phone system a service call works on. */
export async function serviceSystem(req: Request, accountId: string | null): Promise<SystemCtx> {
  const staff = await requireServiceStaff(req);
  if (!accountId) throw new PbxError("Which customer?");
  const { data } = await createServiceRoleClient().from("accounts").select("id, name, domain").eq("id", accountId).maybeSingle();
  if (!data?.domain) throw new PbxError("That customer doesn't exist.", 404);
  return { accountId: String(data.id), accountName: String(data.name), domain: String(data.domain), by: staff.email };
}
