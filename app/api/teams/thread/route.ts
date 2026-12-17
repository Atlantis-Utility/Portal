import { NextResponse } from "next/server";
import { TeamsError, teamsChatIdOf, teamsMarkRead, teamsThread } from "@/lib/teams";
import { refuse, teamsActor } from "@/lib/teams-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** One Teams chat's messages (?session=teams:<chat id>), oldest first, shaped like text messages. */
export async function GET(req: Request) {
  try {
    const chatId = teamsChatIdOf(new URL(req.url).searchParams.get("session") ?? "");
    if (!chatId) throw new TeamsError("No such conversation.", 404);
    const { teams } = await teamsActor();
    const messages = await teamsThread(teams, chatId);
    // Opening a chat reads it, here and in Teams, as it does for texts.
    await teamsMarkRead(teams, chatId, true).catch(() => {});
    return NextResponse.json({ messages, names: {} });
  } catch (err) {
    return refuse(err);
  }
}
