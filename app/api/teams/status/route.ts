import { NextResponse } from "next/server";
import { requireEmployee } from "@/lib/api-auth";
import { TeamsError, teamsFor } from "@/lib/teams";
import { refuse } from "@/lib/teams-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Whether the signed-in person has Teams connected, and as whom. */
export async function GET() {
  try {
    const actor = await requireEmployee();
    try {
      const t = await teamsFor(actor.email);
      return NextResponse.json({ connected: true, email: t.me.email, name: t.me.name });
    } catch (err) {
      if (err instanceof TeamsError && err.code === "connect") return NextResponse.json({ connected: false, reason: err.message });
      throw err;
    }
  } catch (err) {
    return refuse(err);
  }
}
