import "server-only";
import { NextResponse } from "next/server";
import { ApiAuthError, requirePageAccess, type EmployeeActor } from "./api-auth";
import { GraphError } from "./microsoft/graph";
import { TeamsError, teamsFor, type TeamsMe } from "./teams";
import { getErrorMessage } from "./utils";

/** Shared by the /api/teams routes: whoever holds Messages, as themselves in Teams. */
export async function teamsActor(): Promise<{ actor: EmployeeActor; teams: TeamsMe }> {
  const actor = await requirePageAccess("/messages");
  return { actor, teams: await teamsFor(actor.email) };
}

export function refuse(err: unknown) {
  if (err instanceof TeamsError) return NextResponse.json({ error: err.message, code: err.code || undefined }, { status: err.status });
  if (err instanceof ApiAuthError || err instanceof GraphError) return NextResponse.json({ error: err.message }, { status: err.status });
  const message = getErrorMessage(err, "Teams isn't answering.");
  console.error("[teams]", message);
  return NextResponse.json({ error: message }, { status: 500 });
}
