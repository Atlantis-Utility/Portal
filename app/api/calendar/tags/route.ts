import { NextResponse, type NextRequest } from "next/server";
import { requirePageAccess, ApiAuthError } from "@/lib/api-auth";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Tags on Calendar days and Outlook meetings (supabase/migration-calendar-tags.sql).
 *
 *   GET            -> { tags: { "<key>": ["urgent", ...] } } for the account's
 *                     days and the caller's own Outlook meetings
 *   PUT {key,tags} -> sets them ([] clears)
 *
 * A day ("day:YYYY-MM-DD") is the team's; an Outlook meeting is keyed by the
 * caller's email, so one person's tags never land on someone else's meeting.
 */

const DAY = /^day:\d{4}-\d{2}-\d{2}$/;
const missing = (m: string) => /calendar_tags/.test(m) && /does not exist|schema cache/.test(m);
const SETUP = "Calendar tags aren't switched on yet: run supabase/migration-calendar-tags.sql.";

export async function GET() {
  try {
    const actor = await requirePageAccess("/calendar");
    const mine = `outlook:${actor.email.toLowerCase()}:`;
    const { data, error } = await createServiceRoleClient().from("calendar_tags").select("item_key, tags")
      .eq("account_id", actor.accountId).or(`item_key.like.day:%,item_key.like.${mine}%`).limit(5000);
    if (error) {
      if (missing(error.message)) return NextResponse.json({ tags: {}, setup: SETUP });
      throw error;
    }
    const tags: Record<string, string[]> = {};
    for (const r of data ?? []) if (r.tags?.length) tags[r.item_key.startsWith(mine) ? `outlook:${r.item_key.slice(mine.length)}` : r.item_key] = r.tags;
    return NextResponse.json({ tags });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[calendar:tags]", err);
    return NextResponse.json({ error: "Couldn't load calendar tags." }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  try {
    const actor = await requirePageAccess("/calendar");
    const body = (await req.json().catch(() => ({}))) as { key?: string; tags?: unknown };
    const key = String(body.key ?? "");
    // The browser names an Outlook meeting as "outlook:<event id>"; it's
    // filed under the caller's own email here.
    let stored: string;
    if (DAY.test(key)) stored = key;
    else if (/^outlook:[\w\-=+/.]{1,400}$/.test(key)) stored = `outlook:${actor.email.toLowerCase()}:${key.slice(8)}`;
    else return NextResponse.json({ error: "Which day or meeting?" }, { status: 400 });
    const tags = Array.isArray(body.tags)
      ? [...new Set(body.tags.map((t) => String(t).trim()).filter((t) => /^[a-z0-9-]{1,40}$/.test(t)))].slice(0, 10)
      : [];
    const db = createServiceRoleClient();
    const { error } = tags.length
      ? await db.from("calendar_tags").upsert(
          { account_id: actor.accountId, item_key: stored, tags, updated_by: actor.name || actor.email, updated_at: new Date().toISOString() },
          { onConflict: "account_id,item_key" },
        )
      : await db.from("calendar_tags").delete().eq("account_id", actor.accountId).eq("item_key", stored);
    if (error) {
      if (missing(error.message)) return NextResponse.json({ error: SETUP }, { status: 503 });
      throw error;
    }
    return NextResponse.json({ ok: true, tags });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[calendar:tags]", err);
    return NextResponse.json({ error: "Couldn't save the tags." }, { status: 500 });
  }
}
