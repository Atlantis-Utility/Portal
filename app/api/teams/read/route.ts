import { NextResponse } from "next/server";
import { TeamsError, teamsChatIdOf, teamsMarkRead } from "@/lib/teams";
import { refuse, teamsActor } from "@/lib/teams-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Marks a Teams chat read or unread, in Teams too: { sessionId, read }. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { sessionId?: string; read?: boolean };
    const chatId = teamsChatIdOf(String(body.sessionId ?? ""));
    if (!chatId) throw new TeamsError("No such conversation.", 404);
    const { teams } = await teamsActor();
    await teamsMarkRead(teams, chatId, body.read !== false);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return refuse(err);
  }
}
