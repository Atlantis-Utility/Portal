import { NextResponse } from "next/server";
import { requireConversation } from "@/lib/messages/access";
import { markRead, waIdOf, waThreadAsSms, WhatsAppError } from "@/lib/whatsapp";
import { refuse } from "@/lib/whatsapp-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One WhatsApp thread's messages (?session=wa:<number>), oldest first, shaped like text messages. */
export async function GET(req: Request) {
  try {
    const session = new URL(req.url).searchParams.get("session") ?? "";
    const waId = waIdOf(session);
    if (!waId) throw new WhatsAppError("No such conversation.", 404);
    const viewer = await requireConversation(session);
    const messages = await waThreadAsSms(viewer.accountId, waId);
    // Opening a thread reads it, as it does for texts (and sends WhatsApp's read receipt).
    await markRead(viewer.accountId, waId).catch(() => {});
    return NextResponse.json({ messages, names: {} });
  } catch (err) {
    return refuse(err);
  }
}
