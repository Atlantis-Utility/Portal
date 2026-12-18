import { NextResponse } from "next/server";
import { requireEmployee, ApiAuthError } from "@/lib/api-auth";
import { extensionFor } from "@/lib/phone";
import { loadLiveCalls } from "@/lib/inbox";
import { getErrorMessage } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The calls the signed-in person is on (or being rung by) right now, on any
 * of their phones: desk phone, mobile app or the portal. The dashboard shows
 * the first one in its top card.
 *
 * Only the person's own extension (from phone_extensions, never the
 * request), and only what's needed to say who they're talking to.
 */
export async function GET() {
  const noStore = { "Cache-Control": "no-store, private" };
  try {
    const actor = await requireEmployee();
    const extension = await extensionFor(actor.accountId, actor.email);
    if (!extension) return NextResponse.json({ calls: [] }, { headers: noStore });
    const calls = (await loadLiveCalls(actor.domain))
      .filter((c) => c.parties.includes(extension))
      .map((c) => {
        const outgoing = c.fromExtension === extension;
        return {
          id: c.id,
          state: c.state,
          outgoing,
          // The other side: who they rang, or who rang them.
          name: outgoing ? "" : c.fromName,
          number: outgoing ? c.toNumber || c.toExtension : c.fromNumber || c.fromExtension,
          startedAt: c.startedAt,
          answeredAt: c.answeredAt,
        };
      });
    return NextResponse.json({ calls }, { headers: noStore });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[phone:live]", getErrorMessage(err, "unknown"));
    return NextResponse.json({ calls: [] }, { headers: noStore });
  }
}
