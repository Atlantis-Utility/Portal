import { NextResponse } from "next/server";
import { logChange } from "@/lib/pbx/changes";
import { removeDeskPhone, retireDeskPhone } from "@/lib/provisioning";
import { refuse, requirePhoneSetup } from "../guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * ?retire=1: stops configuring a phone that's been replaced (its lines stay,
 * the new phone uses them). Otherwise removes a phone the portal set up,
 * and the device it made for it. ?account= names the phone system.
 */
export async function DELETE(req: Request, ctx: { params: Promise<{ mac: string }> }) {
  try {
    const q = new URL(req.url).searchParams;
    const actor = await requirePhoneSetup(q.get("account"));
    const { mac } = await ctx.params;
    const retire = q.get("retire") === "1";
    const snap = retire ? await retireDeskPhone(actor.domain, mac) : await removeDeskPhone(actor.domain, mac);
    const pretty = snap.mac.toUpperCase().match(/.{2}/g)?.join(":");
    await logChange(actor, {
      resource: retire ? "retire" : "phone",
      key: snap.mac,
      action: "delete",
      summary: retire ? `Retired the old phone ${pretty} (extension ${snap.extension})` : `Removed the phone ${pretty} from extension ${snap.extension}`,
      before: snap,
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
