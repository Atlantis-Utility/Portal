/**
 * The tags a conversation (and the task it makes) can carry.
 *
 * Each account keeps its own list (table message_tag_sets, edited from
 * Messages or Tasks with "Manage tags"): people add, rename, recolour and
 * delete them. Still a list rather than free text, because a tag only earns
 * its place if somebody else can filter by it - and "follow up",
 * "Follow-Up" and "followup" are three tags that each find a third of the
 * threads.
 *
 * Conversations store a tag's key, which never changes when it's renamed.
 * Two keys mean something to Tasks: "urgent" makes the task high priority,
 * "resolved" moves it to Done. Deleting a tag hides it everywhere.
 *
 * Colours are named, and each name maps to token classes that darken with
 * the theme by themselves (app/globals.css).
 */

export const TAG_COLORS = {
  rose:   { label: "Red",    className: "bg-tint-rose text-ink-rose",     dot: "bg-ink-rose" },
  orange: { label: "Orange", className: "bg-tint-orange text-ink-orange", dot: "bg-ink-orange" },
  amber:  { label: "Amber",  className: "bg-tint-amber text-ink-amber",   dot: "bg-ink-amber" },
  green:  { label: "Green",  className: "bg-tint-green text-ink-green",   dot: "bg-ink-green" },
  teal:   { label: "Teal",   className: "bg-tint-teal text-ink-teal",     dot: "bg-ink-teal" },
  blue:   { label: "Blue",   className: "bg-tint-blue text-ink-blue",     dot: "bg-ink-blue" },
  indigo: { label: "Indigo", className: "bg-tint-indigo text-ink-indigo", dot: "bg-ink-indigo" },
  violet: { label: "Purple", className: "bg-tint-violet text-ink-violet", dot: "bg-ink-violet" },
  pink:   { label: "Pink",   className: "bg-tint-pink text-ink-pink",     dot: "bg-ink-pink" },
  slate:  { label: "Grey",   className: "bg-tint-slate text-ink-slate",   dot: "bg-ink-slate" },
} as const;

export type TagColor = keyof typeof TAG_COLORS;
export const TAG_COLOR_NAMES = Object.keys(TAG_COLORS) as TagColor[];

/** A tag as the account stores it. */
export interface StoredTag {
  key: string;
  label: string;
  color: TagColor;
}

/** A tag ready to draw. */
export interface MessageTag extends StoredTag {
  /** Tailwind classes for the chip, light and dark both handled. */
  className: string;
  /** The dot used where there isn't room for the whole chip. */
  dot: string;
}

/** What an account has until it changes anything. */
export const DEFAULT_TAGS: StoredTag[] = [
  { key: "urgent",    label: "Urgent",    color: "rose" },
  { key: "follow-up", label: "Follow up", color: "amber" },
  { key: "support",   label: "Support",   color: "blue" },
  { key: "billing",   label: "Billing",   color: "violet" },
  { key: "sales",     label: "Sales",     color: "teal" },
  { key: "resolved",  label: "Resolved",  color: "green" },
];

export const MAX_TAGS = 40;
export const MAX_TAG_LABEL = 30;

export function drawTag(t: StoredTag): MessageTag {
  const c = TAG_COLORS[t.color] ?? TAG_COLORS.slate;
  return { ...t, className: c.className, dot: c.dot };
}

/** "Follow up!" -> "follow-up". */
export function tagKeyOf(label: string): string {
  return label.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "tag";
}

/**
 * Checks and tidies a list someone sent: labels trimmed and unique (ignoring
 * case), known colours, keys kept for existing tags and made for new ones.
 * Throws a message fit to show.
 */
export function cleanTagList(input: unknown): StoredTag[] {
  if (!Array.isArray(input)) throw new Error("Send the list of tags.");
  if (input.length > MAX_TAGS) throw new Error(`Up to ${MAX_TAGS} tags.`);
  const out: StoredTag[] = [];
  const labels = new Set<string>();
  const keys = new Set<string>();
  // Existing tags keep their keys, so a new tag can't take one of theirs.
  const kept = new Set(
    (input as Array<Record<string, unknown>>)
      .map((r) => r?.key)
      .filter((k): k is string => typeof k === "string" && /^[a-z0-9-]{1,48}$/.test(k)),
  );
  for (const raw of input as Array<Record<string, unknown>>) {
    const label = String(raw?.label ?? "").replace(/\s+/g, " ").trim();
    if (!label) throw new Error("Every tag needs a name.");
    if (label.length > MAX_TAG_LABEL) throw new Error(`"${label.slice(0, 20)}…" is too long: up to ${MAX_TAG_LABEL} characters.`);
    if (labels.has(label.toLowerCase())) throw new Error(`There are two tags called "${label}".`);
    labels.add(label.toLowerCase());
    const color = (TAG_COLOR_NAMES as string[]).includes(String(raw?.color)) ? (raw.color as TagColor) : "slate";
    const own = typeof raw?.key === "string" && /^[a-z0-9-]{1,48}$/.test(raw.key) ? raw.key : "";
    let key = own || tagKeyOf(label);
    if (keys.has(key) || (!own && kept.has(key))) {
      let n = 2;
      while (keys.has(`${key}-${n}`) || kept.has(`${key}-${n}`)) n++;
      key = `${key}-${n}`;
    }
    keys.add(key);
    out.push({ key, label, color });
  }
  return out;
}
