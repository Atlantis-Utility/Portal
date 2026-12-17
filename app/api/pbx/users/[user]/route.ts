import { NextResponse } from "next/server";
import { listDeskPhones } from "@/lib/provisioning";
import { getForwarding } from "@/lib/pbx/forwarding";
import { PbxError, refuse, requireSystem } from "@/lib/pbx/guard";
import { RingLogixError } from "@/lib/ringlogix";
import { deleteUser, getUser, listDevices, setVoicemailPin, updateUser, type UserPatch } from "@/lib/pbx/users";
import { loginInfo } from "@/lib/pbx/login";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ user: string }> };
const account = (req: Request) => new URL(req.url).searchParams.get("account");

/** One extension: its settings, forwarding, devices and desk phones. */
export async function GET(req: Request, { params }: Ctx) {
  try {
    const ctx = await requireSystem(account(req));
    const { user } = await params;
    // Forwarding can be refused on its own: RingLogix answers 401 "Issue
    // with timeframe access" for the answer rules of every user whose role
    // is "No Portal" (41/41 refused, 69/69 other roles fine, 2026-12-03),
    // in v1 and v2 alike.
    // The rest of the extension still opens; the Forwarding tab says why.
    let forwardingError = "";
    const [u, forwarding, devices, phones] = await Promise.all([
      getUser(ctx.domain, user),
      getForwarding(ctx.domain, user).catch((err) => {
        if (!(err instanceof RingLogixError)) throw err;
        // (The reason is only in a Warning header, which coreApi doesn't keep.)
        forwardingError = err.status === 401
          ? "The phone system doesn't let the portal read forwarding for people with the \"No Portal\" role (401: Issue with timeframe access). Change it in the phone system's own portal for now."
          : `The phone system refused this person's forwarding (${err.status}${err.reason ? `: ${err.reason}` : ""}).`;
        return [];
      }),
      listDevices(ctx.domain, user),
      listDeskPhones(ctx.domain),
    ]);
    if (!u) throw new PbxError(`There's no extension ${user}.`, 404);
    const login = await loginInfo(ctx.domain, user, u).catch(() => null);
    return NextResponse.json({ user: u, login, forwarding, forwardingError, devices, phones: phones.filter((p) => p.extension === user || p.lines.some((l) => l.replace(/\D+$/, "") === user)) });
  } catch (err) {
    return refuse(err);
  }
}

/** { patch?: UserPatch, pin?: string }: settings, and/or a new voicemail PIN. */
export async function PATCH(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { patch?: UserPatch; pin?: string };
    const ctx = await requireSystem(account(req));
    const { user } = await params;
    let u = null;
    if (body.patch && Object.keys(body.patch).length) u = await updateUser(ctx, user, body.patch);
    if (body.pin) await setVoicemailPin(ctx, user, String(body.pin));
    if (!u && !body.pin) throw new PbxError("Nothing to change.");
    return NextResponse.json({ user: u ?? (await getUser(ctx.domain, user)) });
  } catch (err) {
    return refuse(err);
  }
}

/** Deletes an extension. The body must repeat the extension number, as typed confirmation. */
export async function DELETE(req: Request, { params }: Ctx) {
  try {
    const body = (await req.json().catch(() => ({}))) as { confirm?: string };
    const ctx = await requireSystem(account(req));
    const { user } = await params;
    if (String(body.confirm ?? "") !== user) throw new PbxError(`Type ${user} to confirm.`);
    await deleteUser(ctx, user);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
