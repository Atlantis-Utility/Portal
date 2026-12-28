/**
 * Official platform marks for the Get the app page. Apple's comes from Simple
 * Icons (CC0); Google Play's is its four-colour triangle; Windows is the
 * four-square mark. Each takes a className for size.
 */

export function AppleLogo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden="true">
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

export function GooglePlayLogo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 256 283" className={className} aria-hidden="true">
      <path fill="#EA4335" d="M119.553 134.916L1.06 259.061a32.14 32.126 0 0 0 47.062 19.071l133.327-75.934z" />
      <path fill="#FBBC04" d="M239.37 113.814L181.715 80.79l-64.898 56.95l65.162 64.28l57.216-32.67a31.345 31.33 0 0 0 0-55.537z" />
      <path fill="#4285F4" d="M1.06 23.487A30.565 30.565 0 0 0 0 31.61v219.327a32.333 32.318 0 0 0 1.06 8.124l122.555-120.966z" />
      <path fill="#34A853" d="m120.436 141.274l61.278-60.483L48.564 4.503A32.854 32.84 0 0 0 32.051 0C17.644-.012 4.978 9.536 1.06 23.399z" />
    </svg>
  );
}

export function WindowsLogo({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 88 88" className={className} aria-hidden="true">
      <path fill="#0078D4" d="M0 0h42v42H0zM46 0h42v42H46zM0 46h42v42H0zM46 46h42v42H46z" />
    </svg>
  );
}
