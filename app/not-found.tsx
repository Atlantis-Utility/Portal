import Link from "next/link";
import { Home, Mail } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center px-4">
      <div className="text-center max-w-sm">
        <div className="brand-mark w-12 h-12 rounded-xl flex items-center justify-center mx-auto mb-6">
          <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
            <path d="M8 2L14 13H2L8 2Z" fill="currentColor" />
          </svg>
        </div>
        <p className="text-[80px] font-semibold tracking-tight text-fg-faint leading-none mb-4">404</p>
        <h1 className="text-xl font-semibold text-fg mb-2">Page not found</h1>
        <p className="text-sm text-fg-muted mb-8">
          The page you&apos;re looking for doesn&apos;t exist or has been moved.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
          <Link
            href="/"
            className="btn btn-primary w-full sm:w-auto"
          >
            <Home />
            Go to Home
          </Link>
          <a
            href="mailto:support@atlantisutility.com"
            className="btn btn-secondary w-full sm:w-auto"
          >
            <Mail />
            Contact Support
          </a>
        </div>
      </div>
    </div>
  );
}
