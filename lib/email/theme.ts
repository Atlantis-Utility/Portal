/**
 * The portal's email look (the call-transcript email is the reference): a
 * white card on the warm page with the orange bar, the wordmark above it and
 * a quiet note below. Colours and type match app/globals.css. Tables and
 * inline styles only, so mail clients keep the layout.
 */

export const EMAIL = {
  ink: "#1c1513", muted: "#6b5f59", subtle: "#8a7f79", line: "#efe4dc", soft: "#f6efea",
  brand: "#df3700", brandInk: "#b52d00", tint: "#fdeee6", canvas: "#faf6f3",
  good: "#15803d", goodTint: "#e7f6ec", bad: "#be123c", badTint: "#fdecef",
  font: "Manrope,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif",
} as const;

/**
 * Dark mode, from the app's dark theme (html.dark in app/globals.css).
 * Mail apps in dark mode otherwise invert the light colours on their own and
 * the greys end up dim on dark grey. Every element coloured from EMAIL gets a
 * class for its colours, and the dark values are set three ways: the
 * standard media query (Apple Mail, Outlook for Mac, iOS), and the
 * [data-ogsc] / [data-ogsb] prefixes that Outlook.com and the new Outlook add
 * in dark mode. Clients that ignore all of it keep the light design.
 */
const DARK = {
  color: { ink: "#f7f2ef", muted: "#c4bab4", subtle: "#a39a95", brand: "#ff7a45", brandInk: "#ff7a45", good: "#3ccf73", bad: "#ff6a52" },
  background: { card: "#1b1817", soft: "#2a2522", canvas: "#110f0e", tint: "#3a1b0f", goodTint: "#0d2e19", badTint: "#3a1410" },
  border: { line: "#433b37", tintLine: "#6b3018" },
};
const LIGHT_BG: Record<keyof typeof DARK.background, string> = {
  card: "#ffffff", soft: EMAIL.soft, canvas: EMAIL.canvas, tint: EMAIL.tint, goodTint: EMAIL.goodTint, badTint: EMAIL.badTint,
};
const LIGHT_BORDER: Record<keyof typeof DARK.border, string> = { line: EMAIL.line, tintLine: "#f6c7b3" };

function darkCss(): string {
  const rules: string[] = [];
  for (const [k, v] of Object.entries(DARK.color)) rules.push([`.ec-${k}`, `color:${v} !important;`].join("{") + "}");
  for (const [k, v] of Object.entries(DARK.background)) rules.push([`.eb-${k}`, `background-color:${v} !important;`].join("{") + "}");
  for (const [k, v] of Object.entries(DARK.border)) rules.push([`.ed-${k}`, `border-color:${v} !important;`].join("{") + "}");
  const media = `@media (prefers-color-scheme: dark){${rules.join("")}}`;
  // Outlook.com / new Outlook: text rules under [data-ogsc], backgrounds under [data-ogsb].
  const ogs = rules.map((r) => (r.startsWith(".eb-") ? `[data-ogsb] ${r}` : `[data-ogsc] ${r}`)).join("");
  return `<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><style>:root{color-scheme:light dark;supported-color-schemes:light dark}${media}${ogs}</style>`;
}

/** Tag each element's EMAIL colours with dark-mode classes and add the dark styles. */
export function withDarkMode(html: string): string {
  const lc = (x: string) => x.toLowerCase();
  const colors = Object.keys(DARK.color).map((k) => [k, lc((EMAIL as Record<string, string>)[k])] as const);
  const tagged = html.replace(/<([a-z][a-z0-9]*)(\s[^>]*?)?\sstyle="([^"]*)"/gi, (whole, tag: string, attrs: string | undefined, style: string) => {
    if (/\sclass=/.test(attrs ?? "")) return whole;
    const st = lc(style);
    const cls: string[] = [];
    for (const [k, v] of colors) if (new RegExp(`(^|;)\\s*color:\\s*${v}(;|$)`).test(st)) cls.push(`ec-${k}`);
    for (const [k, v] of Object.entries(LIGHT_BG)) if (new RegExp(`background(-color)?:\\s*${lc(v)}(;|\\s|$)`).test(st)) cls.push(`eb-${k}`);
    for (const [k, v] of Object.entries(LIGHT_BORDER)) if (st.includes(lc(v)) && /border/.test(st)) cls.push(`ed-${k}`);
    return cls.length ? `<${tag}${attrs ?? ""} class="${cls.join(" ")}" style="${style}"` : whole;
  });
  return tagged.replace(/<html>/i, `<html><head>${darkCss()}</head>`);
}

/** The page, wordmark, card and footer around an email's own rows (`<tr>`s, padded 28px). */
export function emailShell({ rows, footer }: { rows: string; footer: string }): string {
  const C = EMAIL;
  return withDarkMode(`<!DOCTYPE html><html><body style="margin:0;padding:0;background:${C.canvas};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.canvas};font-family:${C.font};">
  <tr><td align="center" style="padding:28px 12px;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;">
    <tr><td style="padding:0 4px 14px;font-size:15px;font-weight:800;color:${C.ink};letter-spacing:-.01em;">Atlantis Utility <span style="font-weight:500;color:${C.subtle};font-size:13px;">Portal</span></td></tr>
    <tr><td style="background:#ffffff;border:1px solid ${C.line};border-radius:18px;overflow:hidden;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
        <tr><td style="height:4px;background:${C.brand};font-size:0;line-height:0;">&nbsp;</td></tr>
        ${rows}
      </table>
    </td></tr>
    <tr><td style="padding:16px 8px 0;font-size:12px;line-height:1.5;color:${C.subtle};text-align:center;">${footer}</td></tr>
  </table>
  </td></tr>
</table></body></html>`);
}

/** A section: a rule, a small uppercase heading, then the body. */
export function emailSection(label: string, body: string): string {
  if (!body) return "";
  const C = EMAIL;
  return `<tr><td style="padding:6px 28px 18px;"><div style="border-top:1px solid ${C.line};padding-top:16px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${C.muted};margin:0 0 10px;">${label}</div>${body}</td></tr>`;
}
