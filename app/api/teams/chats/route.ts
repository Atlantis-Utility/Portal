import { NextResponse } from "next/server";
import { tenantDomain } from "@/lib/tenancy";
import { teamsConversations } from "@/lib/teams";
import { refuse, teamsActor } from "@/lib/teams-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The signed-in person's own Teams chats, for Messages. 409 with
 * `code: "connect"` when they still have to connect Teams.
 */
export async function GET() {
  try {
    const { teams } = await teamsActor();
    const conversations = await teamsConversations(teams, await tenantDomain());
    return NextResponse.json({ conversations, me: { name: teams.me.name, email: teams.me.email } });
  } catch (err) {
    return refuse(err);
  }
}
