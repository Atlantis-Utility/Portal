import { NextRequest, NextResponse } from "next/server";
import { ApiAuthError, requireEmployee, requirePageAccess } from "@/lib/api-auth";
import { cleanTagList, DEFAULT_TAGS, type StoredTag } from "@/lib/message-tags";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getErrorMessage } from "@/lib/utils";
import { recordEvent } from "@/lib/portal-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TABLE = "message_tag_sets";
const notSetUp = (m: string) => /message_tag_sets/.test(m) && /does not exist|schema cache/.test(m);

function refuse(err: unknown) {
  if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
  const message = getErrorMessage(err, "Something went wrong");
  if (notSetUp(message)) {
    return NextResponse.json({ error: "Custom tags aren't set up yet: run supabase/migration-message-tags.sql." }, { status: 503 });
  }
  return NextResponse.json({ error: message }, { status: 500 });
}

/** The account's tags, in order (the built-in six until it changes them). */
export async function GET() {
  try {
    const actor = await requireEmployee();
    const { data, error } = await createServiceRoleClient()
      .from(TABLE).select("tags").eq("account_id", actor.accountId).maybeSingle();
    if (error) {
      if (notSetUp(error.message)) return NextResponse.json({ tags: DEFAULT_TAGS, custom: false });
      throw error;
    }
    let tags: StoredTag[] = DEFAULT_TAGS;
    if (data) {
      try { tags = cleanTagList(data.tags); } catch { tags = DEFAULT_TAGS; }
    }
    return NextResponse.json({ tags, custom: Boolean(data) });
  } catch (err) {
    return refuse(err);
  }
}

/** Replaces the whole list: { tags: [{ key?, label, color }] }. Anyone who works in Messages or Tasks. */
export async function PUT(req: NextRequest) {
  try {
    const actor = await requirePageAccess("/messages").catch(() => requirePageAccess("/tasks"));
    const body = (await req.json().catch(() => ({}))) as { tags?: unknown };
    let tags: StoredTag[];
    try {
      tags = cleanTagList(body.tags);
    } catch (e) {
      return NextResponse.json({ error: getErrorMessage(e, "Those tags can't be saved.") }, { status: 400 });
    }
    const { error } = await createServiceRoleClient().from(TABLE).upsert({
      account_id: actor.accountId,
      tags,
      updated_by: actor.email,
      updated_at: new Date().toISOString(),
    });
    if (error) throw error;
    console.log(`[message-tags] ${actor.email} saved ${tags.length} tags for account ${actor.accountId}`);
    await recordEvent({
      accountId: actor.accountId,
      kind: "tags.changed",
      title: "Conversation tags were updated",
      detail: `${tags.length} tag${tags.length === 1 ? "" : "s"}: ${tags.map((t) => t.label).slice(0, 6).join(", ")}${tags.length > 6 ? "…" : ""}`,
      actor: { email: actor.email, name: actor.name },
      href: "/messages",
    });
    return NextResponse.json({ tags, custom: true });
  } catch (err) {
    return refuse(err);
  }
}
