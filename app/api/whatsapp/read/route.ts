import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { requireConversation } from "@/lib/messages/access";
import { markRead, waIdOf, WhatsAppError } from "@/lib/whatsapp";
import { refuse } from "@/lib/whatsapp-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Marks a WhatsApp thread read (and sends WhatsApp's read receipt) or back
 * to unread: { sessionId, read }. Unread only changes it here.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { sessionId?: string; read?: boolean };
    const sessionId = String(body.sessionId ?? "");
    const waId = waIdOf(sessionId);
    if (!waId) throw new WhatsAppError("No such conversation.", 404);
    const viewer = await requireConversation(sessionId);
    if (body.read !== false) {
      await markRead(viewer.accountId, waId);
    } else {
      // Their latest message goes back to unread.
      const db = createServiceRoleClient();
      const { data } = await db.from("whatsapp_messages").select("id").eq("account_id", viewer.accountId).eq("wa_id", waId).eq("direction", "in")
        .order("created_at", { ascending: false }).limit(1);
      if (data?.[0]) await db.from("whatsapp_messages").update({ status: "received" }).eq("id", data[0].id);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
