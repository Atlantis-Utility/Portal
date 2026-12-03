import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { deleteSchedule, updateSchedule, type Day, type Range, type Schedule } from "@/lib/pbx/schedules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** { weekly?, dates? } (a schedule keeps its name) */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { weekly?: Record<Day, Range[]>; dates?: Schedule["dates"] };
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { id } = await params;
    return NextResponse.json({ schedule: await updateSchedule(ctx, id, body) });
  } catch (err) {
    return refuse(err);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const { id } = await params;
    await deleteSchedule(ctx, id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
