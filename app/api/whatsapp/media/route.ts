import { requireConversation } from "@/lib/messages/access";
import { mediaFor, waIdOf, WhatsAppError } from "@/lib/whatsapp";
import { refuse } from "@/lib/whatsapp-api";
import { createServiceRoleClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A WhatsApp attachment (?session=wa:<number>&id=<message id>). Meta's
 * media links need the access token, so they only ever go through here.
 */
export async function GET(req: Request) {
  try {
    const q = new URL(req.url).searchParams;
    const session = q.get("session") ?? "";
    const id = Number(q.get("id"));
    const waId = waIdOf(session);
    if (!waId || !Number.isFinite(id)) throw new WhatsAppError("No such attachment.", 404);
    const viewer = await requireConversation(session);
    // The message must belong to this thread, not just this account.
    const { data } = await createServiceRoleClient().from("whatsapp_messages").select("id").eq("account_id", viewer.accountId).eq("wa_id", waId).eq("id", id).maybeSingle();
    if (!data) throw new WhatsAppError("No such attachment.", 404);
    const media = await mediaFor(viewer.accountId, id);
    return new Response(media.body, {
      headers: {
        "Content-Type": media.mime,
        "Content-Disposition": `${q.has("download") ? "attachment" : "inline"}; filename="${media.name.replace(/[^\w.\- ]/g, "_")}"`,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err) {
    return refuse(err);
  }
}
