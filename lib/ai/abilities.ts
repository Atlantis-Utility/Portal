/**
 * What the assistant may do for one person, ticked in Edit Profile
 * (employees.data.aiAccess, a list of ability keys).
 *
 * Each ability is a group of the assistant's lookups and actions. Turning
 * one off removes those tools from the person's chats and refuses the
 * matching "Do it" cards on the server. It never widens anything: every
 * lookup still goes through the portal's own pages with the person's own
 * sign-in, so an ability only helps where they already hold the page
 * (Billing needs the Billing page, and so on).
 *
 * No list saved = every ability. Once there is a list, the list decides,
 * administrators included (the same rule as page options).
 */
export interface AiAbility {
  key: string;
  label: string;
  hint: string;
  /** The page it works on; without it the ability does nothing. */
  page?: string;
  /** Atlantis administrators only, whatever is ticked. */
  staff?: boolean;
  /** The assistant's tools in this group. */
  tools: string[];
  /** The "Do it" cards in this group. */
  actions: string[];
}

export const AI_ABILITIES: AiAbility[] = [
  {
    key: "tasks", label: "Tasks and calendar", page: "/tasks",
    hint: "Find, create and update tasks; add meetings; answer \"what's on today\".",
    tools: ["search_tasks", "calendar", "propose_task", "propose_task_update", "propose_meeting"],
    actions: ["task", "meeting", "task_update"],
  },
  {
    key: "texts", label: "Texts", page: "/messages",
    hint: "Find and read conversations they can see, and draft texts for them to send.",
    tools: ["search_messages", "read_conversation", "propose_text"],
    actions: ["text"],
  },
  {
    key: "contacts", label: "Contacts", page: "/contacts",
    hint: "Look up contacts and draft new ones.",
    tools: ["search_contacts", "propose_contact"],
    actions: ["contact"],
  },
  {
    key: "calls", label: "Calls and voicemail", page: "/inbox",
    hint: "Answer questions about recent calls and voicemails they can see.",
    tools: ["recent_calls"],
    actions: [],
  },
  {
    key: "billing", label: "Billing", page: "/billing",
    hint: "Answer questions about invoices and what's owed. Read only: it can't create or change an invoice.",
    tools: ["search_invoices"],
    actions: [],
  },
  {
    key: "phone_system", label: "Customers' phone systems", staff: true,
    hint: "Atlantis administrators only. Read any customer's setup and plan changes (hours, closures, greetings, routing). Every plan still needs an approval.",
    tools: ["list_customers", "phone_system_overview", "propose_phone_change"],
    actions: ["phone_change", "phone_approve", "phone_revise", "phone_discard"],
  },
];

export const AI_ABILITY_KEYS = AI_ABILITIES.map((a) => a.key);

/** Tools that belong to no ability (looking up colleagues) stay available. */
const TOOL_ABILITY = new Map(AI_ABILITIES.flatMap((a) => a.tools.map((t) => [t, a.key] as const)));
const ACTION_ABILITY = new Map(AI_ABILITIES.flatMap((a) => a.actions.map((t) => [t, a.key] as const)));

/** The abilities someone holds: the saved list, or all of them when none is saved. */
export function aiAbilitiesOf(saved: unknown): string[] {
  if (!Array.isArray(saved)) return [...AI_ABILITY_KEYS];
  return saved.filter((k): k is string => typeof k === "string" && AI_ABILITY_KEYS.includes(k));
}

export function toolAllowed(tool: string, abilities: string[]): boolean {
  const key = TOOL_ABILITY.get(tool);
  return !key || abilities.includes(key);
}

export function actionAllowed(action: string, abilities: string[]): boolean {
  const key = ACTION_ABILITY.get(action);
  return !key || abilities.includes(key);
}
