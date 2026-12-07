import { NextResponse } from "next/server";
import { requireConversation, currentViewer } from "@/lib/messages/access";
import { sendMessage, waIdOf, waSessionId, waNumber, WhatsAppError } from "@/lib/whatsapp";
import { refuse } from "@/lib/whatsapp-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Sends on WhatsApp. A reply names the thread (sessionId "wa:<number>"); a
 * new conversation names the number (to) and must be a template, since
 * WhatsApp only allows those until the customer writes back.
 *
 * JSON { sessionId | to, text?, template?: { name, language, params? } },
 * or multipart with the same fields plus `file` for an attachment.
 */
export async function POST(req: Request) {
  try {
    let sessionId = "", to = "", text = "";
    let template: { name: string; language: string; params?: string[] } | undefined;
    let file: File | undefined;
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const form = await req.formData();
      sessionId = String(form.get("sessionId") ?? "");
      to = String(form.get("to") ?? "");
      text = String(form.get("text") ?? "");
      const f = form.get("file");
      if (f && typeof f === "object" && "arrayBuffer" in f && (f as File).size > 0) file = f as File;
    } else {
      const body = (await req.json().catch(() => ({}))) as { sessionId?: string; to?: string; text?: string; template?: typeof template };
      sessionId = String(body.sessionId ?? "");
      to = String(body.to ?? "");
      text = String(body.text ?? "");
      if (body.template?.name) {
        template = {
          name: String(body.template.name),
          language: String(body.template.language || "en_US"),
          params: Array.isArray(body.template.params) ? body.template.params.map(String).slice(0, 10) : undefined,
        };
      }
    }

    const number = sessionId ? waIdOf(sessionId) : waNumber(to);
    if (!number) throw new WhatsAppError("Name the conversation or a WhatsApp number.");
    // Replying to a thread respects its access rule; a brand-new number has none yet.
    const viewer = sessionId ? await requireConversation(sessionId) : await currentViewer();
    if (!sessionId && !template) throw new WhatsAppError("A new WhatsApp conversation has to start with an approved template.", 409);

    const message = await sendMessage(
      { accountId: viewer.accountId, email: viewer.email, name: viewer.name || viewer.email },
      { to: number, text, template, file },
    );
    return NextResponse.json({ ok: true, sessionId: waSessionId(number), message });
  } catch (err) {
    return refuse(err);
  }
}
