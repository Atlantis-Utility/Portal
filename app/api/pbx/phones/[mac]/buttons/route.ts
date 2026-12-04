import { NextResponse } from "next/server";
import { getButtons, saveButtons, type ButtonInput } from "@/lib/pbx/buttons";
import { refuse, requireSystem } from "@/lib/pbx/guard";
import { listSchedules } from "@/lib/pbx/schedules";
import { listUsers } from "@/lib/pbx/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ mac: string }> };
const account = (req: Request) => new URL(req.url).searchParams.get("account");

/** A desk phone's buttons. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const ctx = await requireSystem(account(req));
    const { mac } = await params;
    // With what the editor offers: every timeframe, and every user (a
    // timeframe toggle can switch a number's routing user, not just a person's).
    const [layout, schedules, users] = await Promise.all([
      getButtons(ctx.domain, mac),
      listSchedules(ctx.domain).catch(() => []),
      listUsers(ctx.domain).catch(() => []),
    ]);
    return NextResponse.json({
      ...layout,
      timeframes: [...new Set(schedules.map((t) => t.name))].sort(),
      users: users.map((u) => ({ user: u.user, name: u.name, kind: u.kind })),
    });
  } catch (err) {
    return refuse(err);
  }
}

/** { model, buttons: [{ feature, target, label, locked?, dynamic?, timeframeUser? }] } in key order, blanks included. */
export async function PUT(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { model?: string; buttons?: ButtonInput[] };
    const ctx = await requireSystem(account(req));
    const { mac } = await params;
    return NextResponse.json({ buttons: await saveButtons(ctx, mac, String(body.model ?? ""), Array.isArray(body.buttons) ? body.buttons : []) });
  } catch (err) {
    return refuse(err);
  }
}
