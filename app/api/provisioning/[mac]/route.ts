import { NextResponse } from "next/server";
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
    if (q.get("retire") === "1") await retireDeskPhone(actor.domain, mac);
    else await removeDeskPhone(actor.domain, mac);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
