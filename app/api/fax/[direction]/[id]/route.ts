import { NextResponse } from "next/server";
import { ApiAuthError, requirePageAccess } from "@/lib/api-auth";
import { FaxError, faxPdf } from "@/lib/fax";
import { getErrorMessage } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A fax's PDF (direction "in" or "out"), only for a fax on one of this account's numbers. */
export async function GET(req: Request, { params }: { params: Promise<{ direction: string; id: string }> }) {
  try {
    const actor = await requirePageAccess("/fax");
    const { direction, id } = await params;
    if (direction !== "in" && direction !== "out") throw new FaxError("No such fax.", 404);
    const res = await faxPdf(actor.accountId, direction, id);
    const download = new URL(req.url).searchParams.has("download");
    return new Response(res.body, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${download ? "attachment" : "inline"}; filename="fax-${direction === "in" ? "received" : "sent"}-${id}.pdf"`,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (err) {
    if (err instanceof ApiAuthError || err instanceof FaxError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: getErrorMessage(err, "Couldn't get the fax.") }, { status: 502 });
  }
}
