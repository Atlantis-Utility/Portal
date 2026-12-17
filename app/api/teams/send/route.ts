import { NextResponse } from "next/server";
import { TeamsError, teamsChatIdOf, teamsSend } from "@/lib/teams";
import { refuse, teamsActor } from "@/lib/teams-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sends a message to a Teams chat as the signed-in person: { sessionId, text }. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { sessionId?: string; text?: string };
    const chatId = teamsChatIdOf(String(body.sessionId ?? ""));
    if (!chatId) throw new TeamsError("No such conversation.", 404);
    const { teams } = await teamsActor();
    await teamsSend(teams, chatId, String(body.text ?? ""));
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
