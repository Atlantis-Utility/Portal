import { NextResponse, type NextRequest } from "next/server";
import { ApiAuthError, requireAdmin, requireStaffAdmin, type AdminActor } from "@/lib/api-auth";
import { EVENT_CATEGORIES, listEvents, type EventCategory } from "@/lib/portal-events";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Portal notifications. A customer's Administrator sees their own account;
 * Atlantis staff see every account (`account=all`, the default for them) or
 * one (`account=<id>`). Everyone else: 403, and the bell isn't shown.
 */
export async function GET(req: NextRequest) {
  try {
    let staff = false;
    let actor: AdminActor;
    try {
      actor = await requireStaffAdmin();
      staff = true;
    } catch {
      actor = await requireAdmin();
    }

    const p = req.nextUrl.searchParams;
    const wanted = p.get("account") ?? "all";
    const accountId = staff ? (wanted === "all" ? null : wanted) : actor.accountId;
    if (staff && accountId && !/^[0-9a-f-]{36}$/i.test(accountId)) {
      return NextResponse.json({ error: "Which account?" }, { status: 400 });
    }
    const cat = p.get("category");
    const category = cat && (EVENT_CATEGORIES as string[]).includes(cat) ? (cat as EventCategory) : null;

    const [result, accounts] = await Promise.all([
      listEvents({ accountId, category, q: p.get("q"), before: p.get("before"), limit: Number(p.get("limit")) || 50 }),
      staff
        ? createServiceRoleClient().from("accounts").select("id, name").order("name").then(({ data }) => (data ?? []) as Array<{ id: string; name: string }>)
        : Promise.resolve([] as Array<{ id: string; name: string }>),
    ]);

    return NextResponse.json(
      { ...result, staff, accounts },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[notifications]", err);
    return NextResponse.json({ error: "Couldn't load notifications." }, { status: 500 });
  }
}
