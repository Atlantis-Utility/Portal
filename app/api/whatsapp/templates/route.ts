import { NextResponse } from "next/server";
import { currentViewer } from "@/lib/messages/access";
import { listTemplates } from "@/lib/whatsapp";
import { withCache } from "@/lib/server-cache";
import { refuse } from "@/lib/whatsapp-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The account's approved WhatsApp templates, for starting a conversation or after 24 hours. */
export async function GET() {
  try {
    const viewer = await currentViewer();
    const templates = await withCache(`wa:templates:${viewer.accountId}`, 120_000, () => listTemplates(viewer.accountId));
    return NextResponse.json({ templates });
  } catch (err) {
    return refuse(err);
  }
}
