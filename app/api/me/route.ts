import { NextResponse, after } from "next/server";
import { ApiAuthError } from "@/lib/api-auth";
import { currentCaller } from "@/lib/tenancy";
import { noteFirstSignIn } from "@/lib/portal-events";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Who the signed-in person is to the server: their account, the account
 * they're looking at, and whether they're Atlantis staff. The browser shows
 * the shell from this; every API decides again for itself, so nothing here
 * is a permission the browser could forge its way past.
 */
export async function GET() {
  try {
    const c = await currentCaller();
    // After the answer: the shell shouldn't wait on a notification.
    after(() => noteFirstSignIn(c));
    return NextResponse.json(
      {
        email: c.email,
        name: c.name,
        isAdmin: c.isAdmin,
        isStaff: c.home.isHome,
        isStaffAdmin: c.home.isHome && c.isAdmin,
        account: { id: c.account.id, name: c.account.name, domain: c.account.domain, isHome: c.account.isHome, status: c.account.status },
        home: { id: c.home.id, name: c.home.name, isHome: c.home.isHome },
        viewingAs: c.viewingAs,
      },
      { headers: { "Cache-Control": "no-store, private" } },
    );
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[me]", err);
    return NextResponse.json({ error: "Couldn't check who you are." }, { status: 500 });
  }
}
