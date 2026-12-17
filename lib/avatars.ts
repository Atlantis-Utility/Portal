/**
 * Profile avatars: 48 3D faces in public/avatars, Microsoft's Fluent Emoji
 * people (MIT, see public/avatars/LICENSE.txt), 256px PNGs in the five
 * real skin tones. Three sets of 16: w01-w16, m01-m16, n01-n16. Each is
 * drawn on a soft tint (avatarBg) so the circle reads as a picture.
 *
 * Until someone picks one, a person gets a default from the set matching
 * the gender on their record (Edit Profile or their own profile), or from
 * the neutral set when none is given. Nothing is ever guessed from a name.
 * The default is chosen by email, so a person keeps the same face on every
 * screen and after every reload.
 */

export type Gender = "woman" | "man" | "unspecified";

export const GENDER_OPTIONS: Array<{ value: Gender; label: string }> = [
  { value: "unspecified", label: "Prefer not to say" },
  { value: "woman", label: "Woman" },
  { value: "man", label: "Man" },
];

const SET_SIZE = 16;
const ids = (prefix: string) => Array.from({ length: SET_SIZE }, (_, i) => `${prefix}${String(i + 1).padStart(2, "0")}`);

export const AVATAR_SETS: Array<{ key: "w" | "m" | "n"; label: string; ids: string[] }> = [
  { key: "w", label: "Set 1", ids: ids("w") },
  { key: "m", label: "Set 2", ids: ids("m") },
  { key: "n", label: "Set 3", ids: ids("n") },
];

export const ALL_AVATARS = AVATAR_SETS.flatMap((s) => s.ids);
const VALID = new Set(ALL_AVATARS);

export const isAvatarId = (id: unknown): id is string => typeof id === "string" && VALID.has(id);
export const avatarSrc = (id: string) => `/avatars/${id}.png`;

const TINTS = ["bg-brand-tint", "bg-surface-3", "bg-tint-orange", "bg-tint-green", "bg-tint-blue", "bg-tint-violet", "bg-tint-pink", "bg-tint-teal"];
/** The soft background an avatar sits on (token classes: they darken with the theme). */
export const avatarBg = (id: string) => TINTS[(Number(id.slice(1)) - 1 + (id[0] === "m" ? 3 : id[0] === "n" ? 5 : 0)) % TINTS.length];

function hash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** The avatar someone shows: their pick, else the default for their gender. */
export function avatarIdFor(p: { avatar?: string | null; gender?: string | null; email?: string | null; name?: string | null }): string {
  if (isAvatarId(p.avatar)) return p.avatar;
  const set = p.gender === "woman" ? "w" : p.gender === "man" ? "m" : "n";
  const key = (p.email || p.name || "").trim().toLowerCase();
  return `${set}${String((hash(key) % SET_SIZE) + 1).padStart(2, "0")}`;
}
