import { NextResponse } from "next/server";
import { teamsSend, teamsStartChat, teamsChatIdOf } from "@/lib/teams";
import { refuse, teamsActor } from "@/lib/teams-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Starts (or finds) a one-to-one Teams chat with a colleague and sends the first message: { email, text }. */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { email?: string; text?: string };
    const { teams } = await teamsActor();
    const sessionId = await teamsStartChat(teams, String(body.email ?? ""));
    if (String(body.text ?? "").trim()) await teamsSend(teams, teamsChatIdOf(sessionId), String(body.text));
    return NextResponse.json({ sessionId });
  } catch (err) {
    return refuse(err);
  }
}
