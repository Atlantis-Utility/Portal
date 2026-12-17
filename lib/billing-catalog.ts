/**
 * What Atlantis sells, as on atlantisutility.com/pricing: four plans billed
 * per user per month, and the add-ons offered on every plan. Shared by the
 * browser and the server.
 *
 * Prices live in Stripe (one product per key, its current monthly price
 * tagged with lookup key `atl_<key>_monthly`). Plans start at the website's
 * prices; add-ons have none until staff set one in Billing → Catalog.
 * Enterprise is priced per client.
 */

export interface CatalogItem {
  key: string;
  name: string;
  /** What the quantity counts, singular: "user", "number". */
  unit: string;
  kind: "plan" | "addon";
  /** The website's price in cents, where it has one. */
  listPrice?: number;
  /** Priced per client (Enterprise). */
  custom?: boolean;
  blurb: string;
  /** Plans: the headline features, as the pricing page lists them. */
  highlights?: string[];
}

export const PLANS: CatalogItem[] = [
  {
    key: "basic", name: "Basic", unit: "user", kind: "plan", listPrice: 1999,
    blurb: "For businesses that need everyday calling.",
    highlights: ["Unlimited calling (US, Canada, Mexico, Puerto Rico)", "One free toll-free number", "Auto attendant", "Mobile app", "Voicemail to email", "Business hours routing"],
  },
  {
    key: "pro", name: "Pro", unit: "user", kind: "plan", listPrice: 2799,
    blurb: "For teams that need more control over calls.",
    highlights: ["Everything in Basic", "Business texting (250 / month)", "Desktop app and video", "Call recording", "Voicemail transcription", "Call parking, paging and presence"],
  },
  {
    key: "premium", name: "Premium", unit: "user", kind: "plan", listPrice: 3499,
    blurb: "For teams that handle a lot of calls.",
    highlights: ["Everything in Pro", "Business texting (1,000 / month)", "Team chat", "Call queues and skill-based routing", "Call center reporting", "Enhanced call blocking"],
  },
  {
    key: "enterprise", name: "Enterprise", unit: "user", kind: "plan", custom: true,
    blurb: "For multiple locations and custom setups.",
    highlights: ["Everything in Premium", "Priority support", "Teams integration and Direct Routing", "SIP trunking", "Multi-site management"],
  },
];

export const ADDONS: CatalogItem[] = [
  { key: "toll_free", name: "Extra toll-free number", unit: "number", kind: "addon", blurb: "More toll-free numbers for departments, locations or campaigns." },
  { key: "extra_number", name: "Extra phone number", unit: "number", kind: "addon", blurb: "More local numbers for teams, locations or campaigns." },
  { key: "fax", name: "Fax to email", unit: "fax line", kind: "addon", blurb: "Send and receive faxes by email and in the portal." },
  { key: "extra_texts", name: "Extra text messages", unit: "pack", kind: "addon", blurb: "More business texts beyond the plan's monthly allowance." },
  { key: "overhead_paging", name: "Overhead paging", unit: "zone", kind: "addon", blurb: "Announce over the building's speakers from any phone." },
  { key: "ai_receptionist", name: "AI receptionist", unit: "agent", kind: "addon", blurb: "Answers, routes and takes messages around the clock." },
  { key: "ai_support", name: "AI support agent", unit: "agent", kind: "addon", blurb: "Handles common support questions by phone." },
  { key: "ai_scheduling", name: "AI booking and scheduling", unit: "agent", kind: "addon", blurb: "Books and changes appointments on calls." },
  { key: "ai_tickets", name: "AI ticket creation", unit: "agent", kind: "addon", blurb: "Turns calls into support tickets." },
  { key: "custom_ai", name: "Custom AI agent", unit: "agent", kind: "addon", blurb: "An AI agent built for one business's own calls." },
];

export const CATALOG: CatalogItem[] = [...PLANS, ...ADDONS];

export const catalogItem = (key: string) => CATALOG.find((c) => c.key === key);
export const lookupKey = (key: string) => `atl_${key}_monthly`;
export const keyOfLookup = (lookup: string | null | undefined) => (lookup && /^atl_[a-z_]+_monthly$/.test(lookup) ? lookup.slice(4, -8) : "");

/** "3 users", "1 number". */
export const units = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : unit.endsWith("s") ? "" : "s"}`;
