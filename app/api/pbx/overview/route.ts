import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { overview } from "@/lib/pbx/overview";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One phone system at a glance (?account=). */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ account: { id: ctx.accountId, name: ctx.accountName, domain: ctx.domain }, ...(await overview(ctx.accountId, ctx.domain)) });
  } catch (err) {
    return refuse(err);
  }
}
