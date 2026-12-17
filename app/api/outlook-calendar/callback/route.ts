import { NextRequest, NextResponse } from "next/server";
import { MS_USER_SCOPES } from "@/lib/microsoft/scopes";
import { requestOrigin } from "@/lib/app-origin";
import { claimsOf } from "@/lib/microsoft/graph";
import { currentLogin, linkMicrosoft } from "@/lib/microsoft/link";

export async function GET(req: NextRequest) {
  // Same origin the connect route sent Microsoft, so the two redirect_uri
  // values match and the cookie lands on the site the person is using.
  const origin = requestOrigin(req);
  const code = req.nextUrl.searchParams.get("code");
  // An administrator approving Teams for the whole company comes back here
  // too (the one redirect address registered with Microsoft), with no code.
  if (req.nextUrl.searchParams.get("state") === "admin-consent") {
    const approved = req.nextUrl.searchParams.get("admin_consent")?.toLowerCase() === "true";
    return NextResponse.redirect(`${origin}/integrations?teams=${approved ? "approved" : "not-approved"}`);
  }
  // Messages sends people here to connect Teams; everyone else came from the calendar.
  const state = req.nextUrl.searchParams.get("state");
  const back = state === "messages" ? "messages?teams" : state === "integrations" ? "integrations?teams" : state === "settings" ? "settings?outlook" : "calendar?outlook";

  if (!code) {
    return NextResponse.redirect(
      `${origin}/${back}=error`
    );
  }

  const tenant = process.env.MS_CALENDAR_TENANT_ID ?? "common";

  try {
    const tokenRes = await fetch(`https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id:     process.env.MS_CALENDAR_CLIENT_ID!,
        client_secret: process.env.MS_CALENDAR_CLIENT_SECRET!,
        grant_type:    "authorization_code",
        code,
        redirect_uri:  `${origin}/api/outlook-calendar/callback`,
        scope:         MS_USER_SCOPES,
      }),
      cache: "no-store",
    });

    const tokens = await tokenRes.json() as { refresh_token?: string; access_token?: string; error?: string; error_description?: string };
    if (!tokenRes.ok || !tokens.refresh_token) {
      console.error(
        `[outlook-calendar:callback] token exchange failed: status=${tokenRes.status} error=${tokens.error} error_description=${tokens.error_description}`
      );
      throw new Error("token_exchange_failed");
    }

    // Whoever is signed in here just proved this Microsoft account is theirs.
    const login = await currentLogin().catch(() => null);
    if (login && tokens.access_token) await linkMicrosoft(login.uid, claimsOf(tokens.access_token).oid).catch(() => {});

    const res = NextResponse.redirect(
      `${origin}/${back}=connected`
    );

    res.cookies.set("outlook_refresh", tokens.refresh_token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 90, // 90 days
      path: "/",
    });

    // Non-httpOnly flag so the client can check connection status
    res.cookies.set("outlook_connected", "1", {
      httpOnly: false,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 60 * 60 * 24 * 90,
      path: "/",
    });

    return res;
  } catch (err) {
    if (!(err instanceof Error && err.message === "token_exchange_failed")) {
      console.error("[outlook-calendar:callback] unexpected failure", err);
    }
    return NextResponse.redirect(
      `${origin}/${back}=error`
    );
  }
}
