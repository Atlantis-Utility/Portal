import "server-only";
import { timingSafeEqual } from "node:crypto";

/**
 * The ERP's server-to-server door (PBX_SERVICE_TOKEN, 32 characters at
 * least, the same value in both apps' settings). A request carrying it names
 * the person it acts for in x-acting-as; who may be named is decided by the
 * caller (lib/tenancy.ts, lib/pbx/service.ts): Atlantis administrators only.
 * Without a token configured the door is shut.
 */
export const serviceToken = () => (process.env.PBX_SERVICE_TOKEN ?? "").trim();

export function serviceTokenOk(authorization: string | null): boolean {
  const want = serviceToken();
  if (want.length < 32) return false;
  const given = (authorization ?? "").replace(/^Bearer\s+/i, "").trim();
  const a = Buffer.from(given), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
