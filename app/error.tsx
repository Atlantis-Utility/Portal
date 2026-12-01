"use client";

import { useEffect } from "react";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center px-4">
      <div className="text-center max-w-sm">
        <div className="brand-mark w-12 h-12 rounded-xl flex items-center justify-center mx-auto mb-6">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
            <path d="M8 2L14 13H2L8 2Z" fill="currentColor" />
          </svg>
        </div>
        <p className="text-[80px] font-semibold tracking-tight text-fg-faint leading-none mb-4">500</p>
        <h1 className="text-xl font-semibold text-fg mb-2">Something went wrong</h1>
        <p className="text-sm text-fg-muted mb-6">
          An unexpected error occurred. Reload the page, or go back to the dashboard.
        </p>

        {/* What actually failed. Without this the page is unreportable: the
            only copy of the error is in a console nobody has open, so "it
            shows 500" is all anyone can say about it. The digest is what
            matches a client error to its server-side log entry. */}
        {error.message && (
          <p className="text-left text-[11px] font-mono text-ink-amber bg-tint-amber border border-ink-amber/30 rounded-lg px-3 py-2 mb-6 break-words">
            {error.message}
            {error.digest && <span className="block text-fg-faint mt-1">digest {error.digest}</span>}
          </p>
        )}

        <div className="flex items-center justify-center gap-3 flex-wrap">
          <button
            onClick={reset}
            className="btn btn-secondary"
          >
            Try again
          </button>
          {/* Distinct from "Try again", which re-renders the same tree from
              the same JavaScript. A reload refetches it, which is the fix when
              the running bundle is the problem: a tab left open across a
              deploy holds chunks that no longer match the server. */}
          <button
            onClick={() => window.location.reload()}
            className="btn btn-secondary"
          >
            Reload
          </button>
          {/* A plain anchor, not <Link>: this is the error boundary, so a
              client-side navigation would keep the broken React tree that got
              us here. A full document load is the point. */}
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a
            href="/"
            className="btn btn-primary"
          >
            Back to dashboard
          </a>
        </div>
      </div>
    </div>
  );
}
