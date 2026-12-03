import { NextResponse } from "next/server";
import { deleteAttendant, getAttendant, updateMenu, type MenuInput } from "@/lib/pbx/attendants";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ user: string }> };
const account = (req: Request) => new URL(req.url).searchParams.get("account");

/** One auto attendant: greeting and menu. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const ctx = await requireSystem(account(req));
    const { user } = await params;
    return NextResponse.json({ attendant: await getAttendant(ctx.domain, user) });
  } catch (err) {
    return refuse(err);
  }
}

/** Changes keys and settings: { keys?: [{ key, action, to }], invalidKey?, noKeyPress?, dialByExtension? }. */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as MenuInput;
    const ctx = await requireSystem(account(req));
    const { user } = await params;
    return NextResponse.json({ menu: await updateMenu(ctx, user, body) });
  } catch (err) {
    return refuse(err);
  }
}

/** Deletes the menu and its extension; the body repeats the extension, as typed confirmation. */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { confirm?: string };
    const ctx = await requireSystem(account(req));
    const { user } = await params;
    if (String(body.confirm ?? "") !== user) throw new PbxError(`Type ${user} to confirm.`);
    await deleteAttendant(ctx, user);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
