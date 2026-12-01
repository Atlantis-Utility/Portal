/**
 * A customer's name as people say it, from RingLogix's domain description.
 *
 * Descriptions are often internal codes ("CamarilloTravelPBX",
 * "805BarbershopPBX", "Agromin Oxnard Mountain View PBX"): the trailing PBX
 * goes, run-together words are split ("JNDesign" -> "JN Design", "805Barbershop"
 * -> "805 Barbershop"), and a name that's already written out is left as is
 * apart from spacing. Acronyms stay acronyms (ABC, WVCBA).
 */
export function customerName(description: string): string {
  // Zero-width characters pasted in with a name.
  let s = (description ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  // "…PBX", "… PBX", "…-PBX", "…_pbx" at the end.
  s = s.replace(/[\s_-]*pbx\s*$/i, "").trim() || s;
  // Underscores and dots as separators.
  s = s.replace(/[_.]+/g, " ");
  // A stray second capital inside a word is a typo, not an acronym:
  // "RiverCHurch" -> "RiverChurch", "SoneHEalth" -> "SoneHealth".
  s = s.replace(/([a-z])([A-Z])([A-Z])([a-z])/g, (_m, a: string, b: string, c: string, d: string) => `${a}${b}${c.toLowerCase()}${d}`);
  // Split joined words: aB -> a B, ABc -> A Bc, 9a -> 9 a, a9 -> a 9.
  s = s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/(\d)([A-Za-z])/g, (m, d: string, l: string, i: number, all: string) => {
      // Keep ordinals and units together: 1st, 2nd, 3rd, 4th.
      return /^(st|nd|rd|th)\b/i.test(all.slice(i + 1)) ? m : `${d} ${l}`;
    })
    .replace(/([A-Za-z])(\d)/g, "$1 $2");
  return s.replace(/\s+/g, " ").trim().slice(0, 120);
}
