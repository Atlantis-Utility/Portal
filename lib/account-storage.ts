/**
 * Browser storage keys, per account.
 *
 * The activity log and notifications live in localStorage, which belongs
 * to the browser, not to whoever is signed in. A customer's entries must
 * not show up for the next account that signs in on the same machine (or
 * for an Atlantis administrator switching between customers), so each
 * account gets its own key. Atlantis's own keeps the original name, so
 * nothing already logged there disappears.
 *
 * auth-context.tsx records the account the session works in.
 */
const ACCOUNT_KEY = "current_account_scope";

export function setStorageAccount(account: { id: string; isHome: boolean } | null): void {
  try {
    if (!account || account.isHome) localStorage.removeItem(ACCOUNT_KEY);
    else localStorage.setItem(ACCOUNT_KEY, account.id);
  } catch { /* storage unavailable */ }
}

export function accountKey(base: string): string {
  try {
    const scope = localStorage.getItem(ACCOUNT_KEY);
    return scope ? `${base}:${scope}` : base;
  } catch {
    return base;
  }
}
