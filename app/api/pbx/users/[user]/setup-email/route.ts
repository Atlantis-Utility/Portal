import { NextResponse } from "next/server";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";
import { getUser } from "@/lib/pbx/users";
import { sendSetupEmail } from "@/lib/pbx/login";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Emails RingLogix's account set-up link to the person, so they choose their
 * own password for SNAPmobile and the web app (the API can't set one).
 */
export async function POST(req: Request, { params }: { params: Promise<{ user: string }> }) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { user } = await params;
    const u = await getUser(ctx.domain, user);
    if (!u) throw new PbxError(`There's no extension ${user}.`, 404);
    await sendSetupEmail(ctx, user, u.email);
    return NextResponse.json({ ok: true, email: u.email });
  } catch (err) {
    return refuse(err);
  }
}
