import { NextResponse } from "next/server";
import { requireEmployee, ApiAuthError } from "@/lib/api-auth";
import { extensionFor } from "@/lib/phone";
import { loadLiveCalls } from "@/lib/inbox";
import { getErrorMessage } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Calls ringing the signed-in person's own extension right now, for the
 * portal phone to offer as "Incoming call" and answer by pickup.
 *
 * RingLogix doesn't deliver incoming calls to the browser's WSS device
 * (seen 2026-12-01: the desk phone and SNAP ring, `<ext>pt` gets no INVITE),
 * so the portal can't be rung directly. It watches the domain's live calls
 * instead, and Answer dials directed pickup (*35 + extension), which pulls
 * the ringing call onto the portal - an outgoing call, which does work.
 *
 * Only the person's own extension (from phone_extensions, never the
 * request), and only what's needed to show who's calling.
 */
export async function GET() {
  const noStore = { "Cache-Control": "no-store, private" };
  try {
    const actor = await requireEmployee();
    const extension = await extensionFor(actor.accountId, actor.email);
    if (!extension) return NextResponse.json({ calls: [], active: [] }, { headers: noStore });
    const live = await loadLiveCalls(actor.domain);
    const calls = live
      .filter((c) => c.state === "ringing" && c.toExtension === extension && c.fromExtension !== extension)
      .map((c) => ({ id: c.id, number: c.fromNumber || c.fromExtension, name: c.fromName }));
    // Calls this person is on right now (picked up on any of their phones),
    // for the portal's "On a call" box. The other side is whoever isn't them.
    const active = live
      .filter((c) => c.state !== "ringing" && c.parties.includes(extension))
      .map((c) => {
        const outgoing = c.fromExtension === extension;
        return {
          id: c.id,
          state: c.state,
          direction: outgoing ? "out" : "in",
          number: outgoing ? c.toNumber || c.toExtension : c.fromNumber || c.fromExtension,
          name: outgoing ? "" : c.fromName,
          answeredAt: c.answeredAt,
        };
      });
    return NextResponse.json({ calls, active }, { headers: noStore });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[phone:ringing]", getErrorMessage(err, "unknown"));
    return NextResponse.json({ calls: [], active: [] }, { headers: noStore });
  }
}
