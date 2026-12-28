import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { claimsOf } from "@/lib/microsoft/graph";
import { linkMicrosoft } from "@/lib/microsoft/link";

// OAuth (Microsoft) sign-in lands here with a PKCE `code` param, Supabase
// requires exchanging it for a session server-side before the browser has
// a valid cookie. Without this route, signInWithOAuth's redirectTo never
// completes the sign-in and the app bounces back to /login.
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/";
  const vaultVerify = searchParams.get("vault_verify") === "1";

  // Signed in from the phone app in the phone's own browser (lib/native-app.ts
  // openSignInInBrowser): the code is only good where the sign-in started,
  // so hand it back to the app, which opens this route again inside itself.
  if (searchParams.get("app") === "1" && !/AtlantisPortalApp\//.test(request.headers.get("user-agent") ?? "")) {
    const back = new URLSearchParams(searchParams);
    back.delete("app");
    return appHandBack(`com.atlantisutility.portal://auth/callback?${back.toString()}`);
  }
  // The same for the desktop app (desktop/), whose browser window has its own scheme.
  if (searchParams.get("app") === "desktop" && !/AtlantisPortalDesktop\//.test(request.headers.get("user-agent") ?? "")) {
    const back = new URLSearchParams(searchParams);
    back.delete("app");
    return appHandBack(`atlantisportal://auth/callback?${back.toString()}`);
  }

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      // Vault "set up passkey" / "forgot passkey" flows send the employee
      // through a fresh Microsoft sign-in to re-prove their identity before
      // letting them create or reset a passkey, neither of those can be
      // gated by "knows the current passkey". This is that proof, valid for
      // a few minutes and consumed by /api/vault/passkey's set/reset path.
      let vaultVerifyErrorCode: string | null = null;
      if (vaultVerify && data.session?.user) {
        const msVerifiedUntil = new Date(Date.now() + 5 * 60 * 1000).toISOString();
        const { error: verifyErr } = await supabase
          .from("vault_passkeys")
          .upsert({ uid: data.session.user.id, ms_verified_until: msVerifiedUntil }, { onConflict: "uid" });
        if (verifyErr) {
          console.error("[auth:callback] failed to stamp vault ms_verified_until", verifyErr);
          // Postgres error code only (e.g. 42P01 = table doesn't exist yet,
          // meaning migration-vault-sharing.sql hasn't been run), safe to
          // surface, not sensitive, and lets the UI give a specific reason
          // instead of a dead-end "try again".
          vaultVerifyErrorCode = verifyErr.code || "unknown";
        }
      }

      const redirectUrl = new URL(next, origin);
      if (vaultVerifyErrorCode) redirectUrl.searchParams.set("ms_verify_error", vaultVerifyErrorCode);

      // loginWithMicrosoft() requests Calendars.Read as part of this same
      // OAuth grant, so Microsoft hands back a calendar-scoped refresh token
      // right here, store it now and calendar sync needs zero extra
      // consent screens. If it's missing (e.g. Azure app registration
      // mismatch, or this was a password-based login with no Azure OAuth at
      // all), fall back to the standalone connect flow via ?post_login=1
      // (see DataPreloader.tsx). Skip this entirely for a vault
      // re-verification, that's a step-up re-auth on top of an existing
      // session, not a fresh login, and the ensuing full-page redirect to
      // /api/outlook-calendar/connect would otherwise yank the employee away
      // from /vault before they can use the verification they just earned.
      // Only Microsoft's: a Google sign-in also hands back a provider
      // token, and it is no use (and no business) as an Outlook token.
      const signedInWith = data.session?.user?.app_metadata?.provider;
      const providerRefreshToken = signedInWith === "azure" ? data.session?.provider_refresh_token : undefined;
      // Signing in WITH Microsoft proves that Microsoft account is this login's (Teams checks it).
      if (signedInWith === "azure" && data.session?.provider_token && data.session.user) {
        await linkMicrosoft(data.session.user.id, claimsOf(data.session.provider_token).oid).catch(() => {});
      }
      if (!providerRefreshToken && !vaultVerify && signedInWith === "azure") {
        redirectUrl.searchParams.set("post_login", "1");
      }

      const res = NextResponse.redirect(redirectUrl);

      if (providerRefreshToken) {
        res.cookies.set("outlook_refresh", providerRefreshToken, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          maxAge: 60 * 60 * 24 * 90, // 90 days
          path: "/",
        });
        res.cookies.set("outlook_connected", "1", {
          httpOnly: false,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          maxAge: 60 * 60 * 24 * 90,
          path: "/",
        });
      }

      return res;
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}

/**
 * The page the phone's browser shows after signing in for the app: it
 * opens the app straight away, with a button in case the browser asks first.
 */
function appHandBack(target: string) {
  const safe = target.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="refresh" content="0;url=${safe}">
<title>Back to Atlantis Portal</title>
<style>
:root{color-scheme:light dark}
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font-family:-apple-system,"Segoe UI",Roboto,sans-serif;background:#faf8f5;color:#1c1917}
@media (prefers-color-scheme:dark){body{background:#151311;color:#f5f5f4}p{color:#a8a29e!important}}
main{text-align:center;padding:32px;max-width:320px}
h1{font-size:20px;margin:0 0 8px}p{margin:0 0 24px;color:#78716c;font-size:15px;line-height:1.45}
a{display:inline-block;background:#df3700;color:#fff;text-decoration:none;border-radius:12px;padding:12px 22px;font-size:15px;font-weight:600}
</style></head><body><main>
<h1>You're signed in</h1>
<p>Going back to the Atlantis Portal app.</p>
<a href="${safe}">Open the app</a>
</main><script>location.replace(${JSON.stringify(target)})</script></body></html>`;
  return new NextResponse(html, {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
