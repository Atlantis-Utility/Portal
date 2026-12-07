import "server-only";
import { NextResponse } from "next/server";
import { ApiAuthError } from "./api-auth";
import { WhatsAppError } from "./whatsapp";
import { getErrorMessage } from "./utils";

/** Shared by the /api/whatsapp routes. */
export function refuse(err: unknown) {
  if (err instanceof ApiAuthError || err instanceof WhatsAppError) return NextResponse.json({ error: err.message }, { status: err.status });
  const message = getErrorMessage(err, "WhatsApp isn't answering.");
  if (/whatsapp_messages/.test(message)) {
    return NextResponse.json({ error: "WhatsApp needs supabase/migration-whatsapp.sql run first." }, { status: 503 });
  }
  console.error("[whatsapp]", message);
  return NextResponse.json({ error: message }, { status: 500 });
}
