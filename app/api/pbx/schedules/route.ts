import { NextResponse } from "next/server";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { createSchedule, listSchedules, type Day, type Range, type Schedule } from "@/lib/pbx/schedules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The phone system's schedules (?account=). */
export async function GET(req: Request) {
  try {
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    return NextResponse.json({ schedules: await listSchedules(ctx.domain) });
  } catch (err) {
    return refuse(err);
  }
}

/** A new schedule: { name, type: "days-of-week", weekly } or { name, type: "specific-dates", dates }. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { name?: string; type?: string; weekly?: Record<Day, Range[]>; dates?: Schedule["dates"] };
    const ctx = await requireSystem(new URL(req.url).searchParams.get("account"));
    const schedule = await createSchedule(ctx, {
      name: String(body.name ?? ""),
      type: body.type === "specific-dates" ? "specific-dates" : "days-of-week",
      weekly: body.weekly,
      dates: body.dates,
    });
    return NextResponse.json({ schedule });
  } catch (err) {
    return refuse(err);
  }
}
