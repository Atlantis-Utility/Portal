import "server-only";
import { connect } from "node:http2";
import { createSign, createPrivateKey, sign as signRaw } from "node:crypto";
import { createServiceRoleClient } from "@/lib/supabase/server";

/**
 * Push notifications to the Atlantis Portal app (mobile/).
 *
 * Android goes through Firebase Cloud Messaging (FIREBASE_SERVICE_ACCOUNT:
 * the service account's JSON key), iPhones straight to Apple (APNS_KEY: the
 * .p8 key's text, APNS_KEY_ID, APNS_TEAM_ID; APNS_SANDBOX=1 for builds run
 * from Xcode). Either half without its settings is skipped, so nothing here
 * fails while the store accounts are still being set up.
 *
 * Tokens the stores say are dead (app removed, signed out) are deleted.
 */

export type Platform = "android" | "ios";

export interface PushMessage {
  title: string;
  body: string;
  /** Portal path opened when the notification is tapped. */
  url?: string;
  /** Replaces an earlier notification with the same tag (one per conversation). */
  tag?: string;
}

const db = () => createServiceRoleClient();
const BUNDLE_ID = () => process.env.APNS_BUNDLE_ID || "com.atlantisutility.portal";

interface ServiceAccount { client_email: string; private_key: string; project_id: string }

function serviceAccount(): ServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const sa = JSON.parse(raw) as ServiceAccount;
    return sa.client_email && sa.private_key && sa.project_id ? sa : null;
  } catch {
    return null;
  }
}

const apnsReady = () => !!(process.env.APNS_KEY && process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID);

export function pushConfigured(): { android: boolean; ios: boolean } {
  return { android: !!serviceAccount(), ios: apnsReady() };
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

// ── Devices ────────────────────────────────────────────────────────────────

export async function registerDevice(d: { token: string; platform: Platform; accountId: string; email: string; appVersion?: string }) {
  const { error } = await db().from("push_devices").upsert({
    token: d.token,
    platform: d.platform,
    account_id: d.accountId,
    email: d.email.toLowerCase(),
    app_version: d.appVersion?.slice(0, 40) ?? null,
    last_seen_at: new Date().toISOString(),
  }, { onConflict: "token" });
  if (error) throw error;
}

/** Only the phone's own owner can take it off (signing out). */
export async function removeDevice(token: string, email: string) {
  await db().from("push_devices").delete().eq("token", token).eq("email", email.toLowerCase());
}

/** Accounts with at least one phone that has the app. */
export async function accountsWithDevices(): Promise<string[]> {
  const { data, error } = await db().from("push_devices").select("account_id");
  if (error) return [];
  return [...new Set(((data ?? []) as Array<{ account_id: string }>).map((r) => r.account_id))];
}

export async function deviceOwners(accountId: string): Promise<string[]> {
  const { data } = await db().from("push_devices").select("email").eq("account_id", accountId);
  return [...new Set(((data ?? []) as Array<{ email: string }>).map((r) => r.email))];
}

// ── Android: Firebase Cloud Messaging (HTTP v1) ────────────────────────────

let fcmToken: { value: string; until: number } | null = null;

async function fcmAccessToken(sa: ServiceAccount): Promise<string> {
  if (fcmToken && fcmToken.until > Date.now() + 60_000) return fcmToken.value;
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${head}.${claims}`);
  const jwt = `${head}.${claims}.${b64url(signer.sign(sa.private_key))}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }),
  });
  const data = (await res.json()) as { access_token?: string; expires_in?: number; error?: string };
  if (!res.ok || !data.access_token) throw new Error(`Firebase sign-in failed: ${data.error ?? res.status}`);
  fcmToken = { value: data.access_token, until: Date.now() + (data.expires_in ?? 3600) * 1000 };
  return data.access_token;
}

/** true = delivered, false = the token is dead, throws on anything else. */
async function sendAndroid(sa: ServiceAccount, token: string, m: PushMessage): Promise<boolean> {
  const access = await fcmAccessToken(sa);
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: m.title, body: m.body },
        data: { url: m.url ?? "/" },
        android: { priority: "high", notification: { tag: m.tag, color: "#df3700", sound: "default" } },
      },
    }),
  });
  if (res.ok) return true;
  const text = await res.text();
  if (res.status === 404 || /UNREGISTERED|INVALID_ARGUMENT.*token/i.test(text)) return false;
  throw new Error(`Firebase ${res.status}: ${text.slice(0, 200)}`);
}

// ── iPhone: Apple Push Notification service ────────────────────────────────

let apnsJwt: { value: string; until: number } | null = null;

function apnsToken(): string {
  if (apnsJwt && apnsJwt.until > Date.now()) return apnsJwt.value;
  const key = createPrivateKey((process.env.APNS_KEY ?? "").replace(/\\n/g, "\n"));
  const head = b64url(JSON.stringify({ alg: "ES256", kid: process.env.APNS_KEY_ID }));
  const claims = b64url(JSON.stringify({ iss: process.env.APNS_TEAM_ID, iat: Math.floor(Date.now() / 1000) }));
  const sig = signRaw("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" });
  const value = `${head}.${claims}.${b64url(sig)}`;
  apnsJwt = { value, until: Date.now() + 50 * 60_000 }; // Apple wants a new one at least hourly
  return value;
}

function sendIos(token: string, m: PushMessage): Promise<boolean> {
  const host = process.env.APNS_SANDBOX === "1" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  const payload = JSON.stringify({
    aps: { alert: { title: m.title, body: m.body }, sound: "default", "thread-id": m.tag },
    url: m.url ?? "/",
  });
  return new Promise((resolve, reject) => {
    const client = connect(host);
    client.on("error", reject);
    const req = client.request({
      ":method": "POST",
      ":path": `/3/device/${token}`,
      authorization: `bearer ${apnsToken()}`,
      "apns-topic": BUNDLE_ID(),
      "apns-push-type": "alert",
      "apns-priority": "10",
      ...(m.tag ? { "apns-collapse-id": m.tag.slice(0, 64) } : {}),
      "content-type": "application/json",
    });
    let status = 0;
    let body = "";
    req.on("response", (h) => { status = Number(h[":status"]); });
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      client.close();
      if (status === 200) resolve(true);
      else if (status === 410 || /BadDeviceToken|Unregistered|DeviceTokenNotForTopic/.test(body)) resolve(false);
      else reject(new Error(`Apple ${status}: ${body.slice(0, 200)}`));
    });
    req.on("error", (e) => { client.close(); reject(e); });
    req.end(payload);
  });
}

// ── Sending ────────────────────────────────────────────────────────────────

/** Sends to every phone of these people on this account. Never throws. */
export async function sendPush(accountId: string, emails: string[], m: PushMessage): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  if (!emails.length) return out;
  const sa = serviceAccount();
  const ios = apnsReady();
  if (!sa && !ios) return out;
  const { data } = await db().from("push_devices").select("token, platform")
    .eq("account_id", accountId).in("email", emails.map((e) => e.toLowerCase()));
  const dead: string[] = [];
  await Promise.all(((data ?? []) as Array<{ token: string; platform: Platform }>).map(async (d) => {
    try {
      let ok: boolean | null = null;
      if (d.platform === "android" && sa) ok = await sendAndroid(sa, d.token, m);
      if (d.platform === "ios" && ios) ok = await sendIos(d.token, m);
      if (ok === true) out.sent++;
      if (ok === false) dead.push(d.token);
    } catch (err) {
      out.failed++;
      console.error("[push]", d.platform, err instanceof Error ? err.message : err);
    }
  }));
  if (dead.length) await db().from("push_devices").delete().in("token", dead);
  return out;
}
