import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { assignSms } from "@/lib/pbx/texting";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** { application: "user" | "callqueue", dest } */
export async function PUT(req: Request, { params }: { params: Promise<{ number: string }> }) {
  try {
    const body = (await req.json().catch(() => ({}))) as { application?: string; dest?: string };
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { number } = await params;
    const application = body.application === "callqueue" ? "callqueue" : "user";
    return NextResponse.json({ number: await assignSms(ctx, number, { application, dest: String(body.dest ?? "") }) });
  } catch (err) {
    return refuse(err);
  }
}
