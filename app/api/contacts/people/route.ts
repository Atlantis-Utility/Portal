import { NextResponse } from "next/server";
import { requireEmployee, ApiAuthError } from "@/lib/api-auth";
import { colleaguesWithBooks } from "@/lib/contact-share";

export const dynamic = "force-dynamic";

/** The people a contact can be shared with: everyone on the account with an extension (so a contact book). */
export async function GET() {
  try {
    const actor = await requireEmployee();
    const people = (await colleaguesWithBooks(actor.accountId)).filter((p) => p.email !== actor.email.toLowerCase());
    return NextResponse.json({ people: people.map(({ email, name }) => ({ email, name })) });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return NextResponse.json({ error: "Couldn't load the team." }, { status: 500 });
  }
}
