import { NextResponse, type NextRequest } from "next/server";
import { requirePageAccess, ApiAuthError } from "@/lib/api-auth";
import { isAvatarId } from "@/lib/avatars";
import { loadContactMeta, setContactAvatar } from "@/lib/contact-meta";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Avatars and sources for the account's contacts (lib/contact-meta.ts):
 * GET all of them at once for the list, PUT { key, avatar } to pick one
 * ("" goes back to the default).
 */

const KEY = /^[\w*]{1,20}:[0-9a-f]{8,64}$/i;

export async function GET() {
  try {
    const actor = await requirePageAccess("/contacts");
    return NextResponse.json(await loadContactMeta(actor.accountId));
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[contacts:meta]", err);
    return NextResponse.json({ error: "Couldn't load contact details." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const actor = await requirePageAccess("/contacts");
    const body = (await req.json().catch(() => ({}))) as { key?: string; avatar?: string };
    const key = String(body.key ?? "");
    const avatar = String(body.avatar ?? "");
    if (!KEY.test(key)) return NextResponse.json({ error: "Which contact?" }, { status: 400 });
    if (avatar && !isAvatarId(avatar)) return NextResponse.json({ error: "That isn't one of the avatars." }, { status: 400 });
    const r = await setContactAvatar(actor.accountId, key, avatar, actor.name || actor.email);
    if (r.setup) return NextResponse.json({ error: r.setup }, { status: 503 });
    return NextResponse.json({ ok: true, avatar });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[contacts:meta]", err);
    return NextResponse.json({ error: "Couldn't save the avatar." }, { status: 500 });
  }
}
