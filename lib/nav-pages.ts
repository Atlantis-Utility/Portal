export interface NavPage {
  href: string;
  label: string;
  section: string;
  /**
   * Held automatically by anyone who holds this other page. For a page that
   * is part of an existing job, so adding it doesn't mean re-ticking it on
   * every user who already does that job. It can still be ticked on its own.
   */
  impliedBy?: string;
  /**
   * Atlantis's own staff only (the customer list). Never shown or granted
   * inside a customer's account, even to its administrators, who otherwise
   * hold every page; the page's API checks requireStaffAdmin regardless.
   */
  staffOnly?: boolean;
}

// This list is the access-control surface, not just a nav menu: AuthGuard
// treats any route missing from it as ungated (`isAllowed` returns true when
// no entry matches), and EditEmployeeDrawer only offers checkboxes for what's
// here. A new page under app/(dashboard) must be added or it is reachable by
// everyone regardless of their grants.
//
// Sections are the grouping the Edit Employee drawer shows, so they're named
// for the job a person does rather than the system a page happens to talk to:
// an admin granting access thinks "this person does sales", not "this person
// needs the RingLogix API". Grants are stored as hrefs, so regrouping or
// renaming a section never invalidates an existing grant.
//
// Nesting matters: AuthGuard matches the longest href, so "/leads/campaigns"
// is granted separately from "/leads" and covers "/leads/campaigns/<id>".
// Detail routes with no entry of their own inherit their parent
// ("/customers/123" is gated by "/customers").
//
// Deliberately absent: /account, which is the signed-in user's own profile and
// should never be revocable.
export const NAV_PAGES: NavPage[] = [
  { href: "/",           label: "Dashboard", section: "Overview" },

  { href: "/messages",   label: "Messages",  section: "Communications" },
  { href: "/inbox",      label: "Activity",  section: "Communications", impliedBy: "/messages" },
  { href: "/workflows",  label: "Workflows", section: "Communications" },
  { href: "/fax",        label: "Fax",       section: "Communications" },

  { href: "/contacts",   label: "Contacts",  section: "People" },
  { href: "/employees",  label: "Users",     section: "People" },

  { href: "/calendar",   label: "Calendar",  section: "Workspace" },
  { href: "/tasks",      label: "Tasks",     section: "Workspace" },
  { href: "/notes",      label: "Notes",     section: "Workspace" },

  { href: "/accounts",   label: "Accounts",  section: "Administration", staffOnly: true },
  { href: "/phone-system", label: "Phone system", section: "Administration", staffOnly: true, impliedBy: "/accounts" },
  { href: "/billing",    label: "Billing",   section: "Administration" },
  { href: "/integrations", label: "Integrations", section: "Administration" },
  { href: "/logs",       label: "Logs",      section: "Administration" },
  { href: "/settings",   label: "Settings",  section: "Administration" },
];

export const ALL_HREFS = NAV_PAGES.map((p) => p.href);

/** Pages only Atlantis staff can ever hold. */
export const STAFF_ONLY_PAGES = NAV_PAGES.filter((p) => p.staffOnly).map((p) => p.href);

/** The pages that exist for an account: a customer's leaves out Atlantis-only ones. */
export function pagesFor(isHomeAccount: boolean): NavPage[] {
  return isHomeAccount ? NAV_PAGES : NAV_PAGES.filter((p) => !p.staffOnly);
}

/** A saved access list plus the pages it implies (see `impliedBy`). */
export function expandAccess(access: string[]): string[];
export function expandAccess(access: string[] | undefined): string[] | undefined;
export function expandAccess(access: string[] | undefined): string[] | undefined {
  if (!access) return access;
  const out = new Set(access);
  for (const p of NAV_PAGES) if (p.impliedBy && out.has(p.impliedBy)) out.add(p.href);
  return [...out];
}

/**
 * Mirrors AuthGuard's rule: `undefined` access means unrestricted, and a
 * route with no entry of its own is covered by the longest matching parent.
 * Use it to hide UI that leads somewhere the guard would 404 on, so a link
 * isn't offered and then refused.
 */
export function hasPageAccess(href: string, access: string[] | undefined): boolean {
  if (!access) return true;
  // The dashboard is everyone's. It's where every sign-in lands, and what
  // it shows is granted panel by panel instead (lib/dashboard-widgets.ts),
  // so withholding the page itself only ever produced a 404 on arrival.
  if (href === "/") return true;
  const page = NAV_PAGES.filter((p) =>
    p.href === "/" ? href === "/" : href === p.href || href.startsWith(`${p.href}/`)
  ).sort((a, b) => b.href.length - a.href.length)[0];
  if (!page) return true;
  return expandAccess(access).includes(page.href);
}

/**
 * The first page this person can actually open, in sidebar order.
 *
 * Signing in lands on "/", and "/" is a grantable page like any other: an
 * employee given only Leads and Settings was dropped on a dashboard they
 * aren't allowed to see, which rendered as a 404. Authenticating and then
 * being told the page doesn't exist reads as "I can't log in", which is
 * exactly how it was reported.
 */
export function firstAllowedPage(access: string[] | undefined): string | null {
  if (!access) return "/";
  const held = expandAccess(access);
  const page = NAV_PAGES.find((p) => held.includes(p.href));
  return page?.href ?? null;
}
