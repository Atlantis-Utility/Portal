"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import BrandMark from "@/components/ui/BrandMark";
import { supabase } from "@/lib/supabase/client";
import { PASSWORD_HINT, passwordProblem } from "@/components/auth/ChangePasswordForm";

/**
 * Where an invite or a reset link lands.
 *
 * The link carries Supabase's one-time token hash as a query parameter
 * (see app/api/auth/password-link/route.ts), which is exchanged for a
 * session here before the new password can be set. Doing it this way rather
 * than through Supabase's own /verify redirect keeps the link pointing at
 * our domain, so it works on localhost and in production without either
 * having to be on Supabase's redirect allowlist.
 */

type Stage = "verifying" | "ready" | "saving" | "done" | "invalid";

const MIN_LENGTH = 8;

function SetPasswordForm() {
  const router = useRouter();
  const params = useSearchParams();
  const tokenHash = params.get("token_hash");
  const type = params.get("type") === "invite" ? "invite" : "recovery";

  const [stage, setStage] = useState<Stage>(tokenHash ? "verifying" : "invalid");
  const [error, setError] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");

  useEffect(() => {
    if (!tokenHash) return;
    let cancelled = false;
    supabase.auth
      .verifyOtp({ token_hash: tokenHash, type })
      .then(({ error: verifyError }) => {
        if (cancelled) return;
        if (verifyError) {
          setError(
            "That link has expired or has already been used. Ask for a new one from the sign-in page.",
          );
          setStage("invalid");
          return;
        }
        setStage("ready");
      })
      .catch(() => {
        if (cancelled) return;
        setError("That link couldn't be checked. Ask for a new one from the sign-in page.");
        setStage("invalid");
      });
    return () => {
      cancelled = true;
    };
  }, [tokenHash, type]);

  async function save() {
    setError("");
    const problem = password.length < MIN_LENGTH ? `Use at least ${MIN_LENGTH} characters.` : passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    if (password !== confirm) {
      setError("Those two don't match.");
      return;
    }
    setStage("saving");
    // Through our route rather than updateUser, so a temporary password's
    // hold is lifted too; the link's own sign-in stands in for the old one.
    const res = await fetch("/api/auth/my-password", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    }).catch(() => null);
    const body = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
    if (!res?.ok) {
      setError(body?.error ?? "Couldn't save it. Try again.");
      setStage("ready");
      return;
    }
    await supabase.auth.refreshSession().catch(() => {});
    setStage("done");
    // Straight in: verifying the link already signed them in, and the
    // password they just set is the one they'll use next time.
    setTimeout(() => router.replace("/"), 900);
  }

  return (
    <div className="w-full max-w-sm">
      <div className="flex flex-col items-center text-center mb-6">
        <BrandMark size={40} />
        <span className="mt-4 text-xl font-semibold text-fg tracking-tight">Atlantis Portal</span>
      </div>

      <div className="card p-8">
        {stage === "verifying" && (
          <div className="flex items-center gap-3 text-sm text-fg-muted">
            <span className="w-4 h-4 border-2 border-line-strong border-t-fg rounded-full animate-spin" />
            Checking your link…
          </div>
        )}

        {stage === "invalid" && (
          <>
            <h1 className="text-lg font-semibold text-fg mb-1">This link won&apos;t work</h1>
            <p className="text-sm text-fg-muted">{error || "The link is missing its token."}</p>
            <a
              href="/login"
              className="btn btn-primary w-full h-10 mt-6"
            >
              Back to sign in
            </a>
          </>
        )}

        {stage === "done" && (
          <>
            <h1 className="text-lg font-semibold text-fg mb-1">You&apos;re all set</h1>
            <p className="text-sm text-fg-muted">Taking you in…</p>
          </>
        )}

        {(stage === "ready" || stage === "saving") && (
          <>
            <div className="mb-6">
              <h1 className="text-lg font-semibold text-fg mb-1">
                {type === "invite" ? "Choose a password" : "Set a new password"}
              </h1>
              <p className="text-sm text-fg-muted">
                {type === "invite"
                  ? "This is what you'll sign in with from now on."
                  : "You'll use this the next time you sign in."}
              </p>
            </div>

            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              <div>
                <label htmlFor="password" className="field-label">
                  New password
                </label>
                <input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={PASSWORD_HINT}
                  className="input h-10"
                />
              </div>
              <div>
                <label htmlFor="confirm" className="field-label">
                  Again, to be sure
                </label>
                <input
                  id="confirm"
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                  className="input h-10"
                />
              </div>
              <button
                type="submit"
                disabled={stage === "saving"}
                className="btn btn-primary w-full h-10"
              >
                {stage === "saving" ? "Saving…" : "Save and sign in"}
              </button>
            </form>
          </>
        )}

        {error && stage !== "invalid" && (
          <p className="mt-4 text-xs text-ink-rose bg-tint-rose border border-ink-rose/30 rounded-lg px-3 py-2">
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

export default function SetPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex items-center justify-center py-24">
          <div className="w-5 h-5 border-2 border-fg border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <SetPasswordForm />
    </Suspense>
  );
}
