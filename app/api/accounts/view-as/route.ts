import { NextResponse, type NextRequest } from "next/server";
import { requireStaffAdmin } from "@/lib/api-auth";
import { setViewAs } from "@/lib/accounts";
import { refuse } from "@/lib/accounts-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Which customer an Atlantis administrator is looking at: { accountId },
 * or null to come back to Atlantis. From then on every request of theirs -
 * and the database's own rules - act on that account (lib/tenancy.ts).
 */
export async function PUT(req: NextRequest) {
  try {
    const actor = await requireStaffAdmin();
    const body = (await req.json().catch(() => ({}))) as { accountId?: string | null };
    const accountId = body.accountId ? String(body.accountId) : null;
    await setViewAs(actor.email, accountId);
    console.log(`[accounts] ${actor.email} is now viewing ${accountId ?? "Atlantis"}`);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
