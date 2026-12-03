import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { listNumbers } from "@/lib/pbx/numbers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The phone system's numbers and where each rings (?account=). */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ numbers: await listNumbers(ctx.domain) });
  } catch (err) {
    return refuse(err);
  }
}
