import { NextResponse, type NextRequest } from "next/server";
import { requireStaffAdmin } from "@/lib/api-auth";
import { requestOrigin } from "@/lib/app-origin";
import { refuse } from "@/lib/teams-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Sends an Atlantis administrator to Microsoft to approve Teams chats (and
 * the calendar) for everyone in the company at once, so nobody meets a
 * consent screen or a "needs admin approval" block. The person approving
 * must be a Microsoft 365 administrator; Microsoft says so if they aren't.
 * Comes back through the calendar callback (the redirect address already
 * registered with Microsoft), which sends them on to Integrations.
 */
export async function GET(req: NextRequest) {
  try {
    await requireStaffAdmin();
    const tenant = process.env.MS_CALENDAR_TENANT_ID ?? "organizations";
    const params = new URLSearchParams({
      client_id: process.env.MS_CALENDAR_CLIENT_ID ?? "",
      scope: "https://graph.microsoft.com/Chat.ReadWrite https://graph.microsoft.com/Calendars.Read",
      redirect_uri: `${requestOrigin(req)}/api/outlook-calendar/callback`,
      state: "admin-consent",
    });
    return NextResponse.redirect(`https://login.microsoftonline.com/${tenant}/v2.0/adminconsent?${params}`);
  } catch (err) {
    return refuse(err);
  }
}
