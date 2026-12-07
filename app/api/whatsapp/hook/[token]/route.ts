import { NextRequest, NextResponse } from "next/server";
import { getByHookHash, logEvent } from "@/lib/integrations/store";
import { hashToken, safeEqual } from "@/lib/integrations/crypto";
import { connectionOf, signedByMeta, takeWebhook } from "@/lib/whatsapp";
import { getErrorMessage } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BYTES = 1024 * 1024;

/**
 * Meta's WhatsApp webhook for one account's connection. The URL's token is
 * the credential (only its hash is stored) and doubles as the verify token;
 * every POST must also carry Meta's signature made with the app secret.
 * Anything wrong answers like a missing route.
 */
async function connection(token: string) {
  if (!token || token.length < 20) return null;
  const row = await getByHookHash(hashToken(token), "whatsapp").catch(() => null);
  return row && row.provider === "whatsapp" ? row : null;
}

/** Meta's one-time check when the webhook is saved: echo the challenge. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const q = req.nextUrl.searchParams;
  const row = await connection(token);
  if (!row || q.get("hub.mode") !== "subscribe" || !safeEqual(q.get("hub.verify_token") ?? "", token)) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  await logEvent(row, { kind: "webhook_in", ok: true, summary: "Meta verified the WhatsApp webhook." }).catch(() => {});
  return new Response(q.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const row = await connection(token);
  if (!row) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const raw = await req.text();
  if (raw.length > MAX_BYTES) return NextResponse.json({ error: "Too large" }, { status: 413 });
  const c = connectionOf(row);
  if (!signedByMeta(c, raw, req.headers.get("x-hub-signature-256"))) {
    await logEvent(row, { kind: "webhook_in", ok: false, summary: "Refused a WhatsApp post whose signature didn't match the app secret." }).catch(() => {});
    return NextResponse.json({ error: "Bad signature" }, { status: 401 });
  }
  if (!row.enabled) return NextResponse.json({ ok: true, ignored: "switched off" });
  try {
    const got = await takeWebhook(c, JSON.parse(raw));
    return NextResponse.json({ ok: true, ...got });
  } catch (err) {
    const message = getErrorMessage(err, "Couldn't take that in.");
    await logEvent(row, { kind: "webhook_in", ok: false, summary: `WhatsApp: ${message}` }).catch(() => {});
    // A 5xx makes Meta retry later, which is what we want for a database hiccup.
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
