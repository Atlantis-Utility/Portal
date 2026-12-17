import "server-only";

/**
 * A person's own Microsoft Graph access, from the refresh token their
 * Microsoft sign-in left in the `outlook_refresh` cookie.
 *
 * One refresh token can be redeemed for any scope the person has consented
 * to, so each feature asks for just its own (the calendar for Calendars.Read,
 * Teams for Chat.ReadWrite). A scope they haven't consented to yet comes back
 * as "consent": they sign in with Microsoft again (MS_USER_SCOPES asks for
 * everything) and it works from then on.
 */

export type DelegatedToken =
  | { ok: true; token: string; claims: GraphClaims }
  | { ok: false; reason: "consent" | "expired" | "not_configured" };

export interface GraphClaims {
  /** The person's Microsoft (Entra) object id. */
  oid: string;
  /** Their tenant. */
  tid: string;
  /** The address they signed in to Microsoft with, lower case. */
  email: string;
  /** Every address the token names for them (sign-in name, email), lower case. */
  emails: string[];
  name: string;
}

const cache = new Map<string, { token: string; claims: GraphClaims; expiresAt: number }>();

/** Graph access tokens are JWTs: the person's ids are in the payload. */
export function claimsOf(token: string): GraphClaims {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, string>;
    const emails = [payload.upn, payload.preferred_username, payload.unique_name, payload.email]
      .map((x) => String(x ?? "").trim().toLowerCase())
      .filter((x, i, all) => x.includes("@") && all.indexOf(x) === i);
    return {
      oid: payload.oid ?? "",
      tid: payload.tid ?? "",
      email: emails[0] ?? "",
      emails,
      name: payload.name ?? "",
    };
  } catch {
    return { oid: "", tid: "", email: "", emails: [], name: "" };
  }
}

export async function delegatedToken(refreshToken: string | undefined, scope: string): Promise<DelegatedToken> {
  if (!refreshToken) return { ok: false, reason: "expired" };
  if (!process.env.MS_CALENDAR_CLIENT_ID || !process.env.MS_CALENDAR_CLIENT_SECRET) return { ok: false, reason: "not_configured" };
  const key = `${scope}\n${refreshToken}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && hit.expiresAt > now + 60_000) return { ok: true, token: hit.token, claims: hit.claims };

  const tenant = process.env.MS_CALENDAR_TENANT_ID ?? "common";
  const res = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.MS_CALENDAR_CLIENT_ID,
      client_secret: process.env.MS_CALENDAR_CLIENT_SECRET,
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      scope: `offline_access ${scope}`,
    }),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
  if (!res.ok || !data.access_token) {
    cache.delete(key);
    // AADSTS65001: the scope was never consented to. Anything else: the grant is gone.
    const consent = /AADSTS65001|consent/i.test(data.error_description ?? "") || data.error === "consent_required";
    if (!consent) console.error(`[graph] token refresh failed: ${data.error ?? res.status} ${String(data.error_description ?? "").split("\r")[0]}`);
    return { ok: false, reason: consent ? "consent" : "expired" };
  }
  const claims = claimsOf(data.access_token);
  cache.set(key, { token: data.access_token, claims, expiresAt: now + (data.expires_in ?? 3600) * 1000 });
  if (cache.size > 500) cache.delete(cache.keys().next().value as string);
  return { ok: true, token: data.access_token, claims };
}

export class GraphError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

/** One Graph call as the person. Throws GraphError with Graph's own message. */
export async function graph<T = Record<string, unknown>>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(path.startsWith("https://") ? path : `https://graph.microsoft.com/v1.0${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
    cache: "no-store",
  });
  if (res.status === 202 || res.status === 204) return {} as T;
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    const err = body.error as { message?: string; code?: string } | undefined;
    const status = res.status === 429 ? 429 : res.status === 404 ? 404 : res.status === 403 ? 403 : res.status >= 500 ? 502 : 400;
    throw new GraphError(`Microsoft: ${err?.message || err?.code || `answered ${res.status}`}`, status);
  }
  return body as T;
}
