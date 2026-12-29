/**
 * What a person sees on the dashboard.
 *
 * The dashboard itself is everybody's: it's the page sign-in lands on, so
 * it isn't something to grant or withhold. What's *on* it is another
 * matter. Unpaid balances, the network's alerts and the headline numbers
 * are management's view of the business, and a caller or a technician has
 * no reason to be shown them.
 *
 * So the page is open and its panels are granted. The default follows the
 * pages somebody holds, because that is the only thing the app knows about
 * what their job is: a caller gets their pipeline and their call sheets, a
 * technician gets their tickets, a manager gets the timeline. Everybody
 * gets today's schedule.
 */
export interface DashboardWidget {
  key: string;
  label: string;
  hint: string;
  /**
   * The page this panel is about. The panel is only offered to somebody
   * who holds that page: a leads panel for an account with no Leads page
   * is a window into something they can't open. Absent means "anyone".
   */
  requires?: string;
  /** Where Edit Profile lists it. */
  group?: "Headline numbers" | "Panels";
  /**
   * On unless someone unticks it. These came after people already had a
   * saved list, so they are stored as an opt-out ("-reply") rather than
   * a grant: otherwise every saved list would have lost them the day they
   * shipped.
   */
  optOut?: boolean;
}

export const DASHBOARD_WIDGETS: DashboardWidget[] = [
  { key: "schedule", label: "Today's Schedule", hint: "Their meetings for today" },
  { key: "messages", label: "Messages", hint: "Unread texts waiting on a reply", requires: "/messages" },
  { key: "work", label: "My Tasks", hint: "What's assigned to them, soonest first", requires: "/tasks" },
  { key: "notes", label: "Recent Notes", hint: "Their latest notes and ones shared with them", requires: "/notes" },
  { key: "activity", label: "Recent Activity", hint: "The notification feed" },
  { key: "reply", label: "Need a reply", hint: "Texts waiting on an answer", requires: "/messages", group: "Headline numbers", optOut: true },
  { key: "missed", label: "Missed today", hint: "Their missed calls today", group: "Headline numbers", optOut: true },
  { key: "opentasks", label: "Open tasks", hint: "Tasks assigned to them", requires: "/tasks", group: "Headline numbers", optOut: true },
  { key: "overdue", label: "Overdue", hint: "Their tasks past due", requires: "/tasks", group: "Headline numbers", optOut: true },
  { key: "pulse", label: "Pulse", hint: "Calls and texts today, and the last 7 days", group: "Panels", optOut: true },
  { key: "queue", label: "Your queue", hint: "Everything waiting on them, in one list", group: "Panels", optOut: true },
  { key: "livecalls", label: "Live calls", hint: "Calls in progress (needs Activity and every extension)", requires: "/inbox", group: "Panels", optOut: true },
];

const OPT_OUT = new Set(DASHBOARD_WIDGETS.filter((w) => w.optOut).map((w) => w.key));

export function isOptOut(key: string): boolean {
  return OPT_OUT.has(key);
}

/** Fallback for a login with no employee record behind it. */
export const DEFAULT_DASHBOARD_WIDGETS = ["schedule"];

/**
 * Whether a panel is even available to somebody, which is a question about
 * the pages they hold rather than about this list.
 */
export function widgetAvailable(widget: DashboardWidget, access: string[] | undefined): boolean {
  if (!widget.requires) return true;
  return !access || access.includes(widget.requires);
}

export function availableWidgets(access: string[] | undefined): DashboardWidget[] {
  return DASHBOARD_WIDGETS.filter((w) => widgetAvailable(w, access));
}

/**
 * What somebody sees before anyone has chosen for them: their own work,
 * and nothing about the business. The three panels that are the business
 * (the headline numbers, the network, the money) stay off until granted,
 * even for somebody who holds those pages.
 */
// The clock is in here for a different reason than the rest, and it is
// also in GRANT_ONLY below: it isn't management's view of the business,
// it's a thing you give to the people whose hours are being tracked.
const BUSINESS_WIDE = new Set(["kpis", "network", "billing", "activity", "timeclock"]);

export function defaultDashboardWidgets(access: string[] | undefined): string[] {
  const keys = availableWidgets(access)
    .filter((w) => !BUSINESS_WIDE.has(w.key))
    .map((w) => w.key);
  // "work" is offered to everyone, so it would otherwise turn up for a
  // caller who holds neither Tickets nor Tasks and has nothing to show.
  const holds = (href: string) => !access || access.includes(href);
  return keys.filter((k) => k !== "work" || holds("/tickets") || holds("/tasks"));
}

export const DASHBOARD_WIDGET_KEYS = DASHBOARD_WIDGETS.map((w) => w.key);

/**
 * Panels an administrator is not handed for being one.
 *
 * Every other panel is a view of something, so "sees everything" covers
 * it. These two are not views, they are somebody's work:
 *
 *   The clock. Being an administrator makes you the person who tracks
 *   other people's hours, not one of the people whose hours are tracked.
 *   It is also in BUSINESS_WIDE, so nobody gets it until it is granted.
 *
 *   Calls today. That is a caller's tally of their own morning, and
 *   management does not make the calls. It stays in everybody else's
 *   default, because for the people who do call it is the point.
 *
 * Either can still be ticked on for an administrator who wants it.
 */
const GRANT_ONLY = new Set(["timeclock", "calls"]);

export function isGrantOnly(key: string): boolean {
  return GRANT_ONLY.has(key);
}

/**
 * An administrator's panels: all of them, less the grant-only ones, plus
 * whichever of those they were actually given. Spelled out as a list
 * rather than left as `undefined`, because "everything" can no longer say
 * what it needs to say.
 */
export function adminDashboardWidgets(saved: string[] | undefined): string[] {
  const granted = new Set(saved ?? []);
  return [
    ...DASHBOARD_WIDGET_KEYS.filter((key) => !GRANT_ONLY.has(key) || granted.has(key)),
    // Unticked headline numbers and panels stay unticked for administrators too.
    ...(saved ?? []).filter((k) => k.startsWith("-")),
  ];
}

/**
 * `undefined` means every panel, which is what the absence of an employee
 * record falls back to. An empty list is a deliberate "nothing", not a
 * missing answer, so it is respected. Either way a grant-only panel is off
 * unless the list names it.
 */
export function canSeeWidget(key: string, widgets: string[] | undefined): boolean {
  if (OPT_OUT.has(key)) return !widgets?.includes(`-${key}`);
  if (!widgets) return !GRANT_ONLY.has(key);
  return widgets.includes(key);
}
