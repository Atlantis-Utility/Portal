import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { listSms } from "@/lib/pbx/texting";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The texting numbers and who gets each one's texts (?account=). */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ numbers: await listSms(ctx.domain) });
  } catch (err) {
    return refuse(err);
  }
}
