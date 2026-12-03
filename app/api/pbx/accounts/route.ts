import { NextResponse } from "next/server";
import { accountChoices, refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The phone systems staff can manage: every active account, Atlantis first. */
export async function GET() {
  try {
    const ctx = await requireSystem();
    return NextResponse.json({ home: ctx.accountId, accounts: await accountChoices() });
  } catch (err) {
    return refuse(err);
  }
}
