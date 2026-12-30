/**
 * The Atlantis email look (the New Year 2027 email is the reference): a
 * cream card with rounded corners on a warm page, the logo and wordmark in a
 * header row, Manrope throughout, amber accents, body text at 16/27, and the
 * company footer. Tables and inline styles only, so mail clients keep the
 * layout. Every email the portal sends is built on emailShell.
 */

export const EMAIL = {
  ink: "#111111", body: "#3d3733", muted: "#5e554f", subtle: "#8a7f78",
  line: "#efe6df", cardLine: "#eadfd7", soft: "#f3ece6", page: "#f6f1ed", card: "#fffbf9",
  brand: "#e8952b", brandInk: "#a8620f", tint: "#fcf0e1", canvas: "#fffbf9",
  good: "#15803d", goodTint: "#e7f6ec", bad: "#be123c", badTint: "#fdecef",
  font: "Manrope,'Segoe UI',Arial,Helvetica,sans-serif",
} as const;

/** Where the logo image is served from (public/email/atlantis-logo.png). */
function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL || "https://portal.atlantisutility.com").replace(/\/$/, "");
}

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
  color: { ink: "#f7f2ef", body: "#ddd4ce", muted: "#c4bab4", subtle: "#a39a95", brand: "#f2a84a", brandInk: "#f2a84a", good: "#3ccf73", bad: "#ff6a52" },
  background: { card: "#1b1817", white: "#221e1c", soft: "#2a2522", page: "#110f0e", tint: "#3a2a12", goodTint: "#0d2e19", badTint: "#3a1410" },
  border: { line: "#433b37", cardLine: "#433b37", tintLine: "#6b4a18" },
};
const LIGHT_BG: Record<keyof typeof DARK.background, string> = {
  card: EMAIL.card, white: "#ffffff", soft: EMAIL.soft, page: EMAIL.page, tint: EMAIL.tint, goodTint: EMAIL.goodTint, badTint: EMAIL.badTint,
};
const LIGHT_BORDER: Record<keyof typeof DARK.border, string> = { line: EMAIL.line, cardLine: EMAIL.cardLine, tintLine: "#f3d3a8" };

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

const FONT_LINK = `<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@400;500;600;700;800&display=swap" rel="stylesheet">`;

/**
 * The page, header (logo, wordmark, a label on the right), card and company
 * footer around an email's own rows. Rows are `<tr>`s padded 0 44px (see
 * emailHero / emailText / emailSection). `footer` is a short note above the
 * company details: why they got it, or how to reply.
 */
export function emailShell({ rows, footer, label = "", preheader = "" }: { rows: string; footer: string; label?: string; preheader?: string }): string {
  const C = EMAIL;
  const logo = `${siteUrl()}/email/atlantis-logo.png`;
  return withDarkMode(`<!DOCTYPE html><html><body style="margin:0;padding:0;background-color:${C.page};">
${preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${preheader}</div>` : ""}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:${C.page};">
<tr><td align="center" style="padding:40px 16px;">
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:${C.card};border-radius:24px;border:1px solid ${C.cardLine};font-family:${C.font};">
    <tr><td style="padding:28px 44px;border-bottom:1px solid ${C.line};">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
        <td valign="middle" style="vertical-align:middle;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td valign="middle" width="31" style="vertical-align:middle;width:31px;padding:0 10px 0 0;line-height:0;font-size:0;"><img src="${logo}" width="31" height="32" alt="Atlantis Utility logo" style="display:block;width:31px;height:32px;border:0;outline:none;"></td>
            <td valign="middle" style="vertical-align:middle;font-family:${C.font};font-size:18px;line-height:32px;font-weight:800;color:${C.ink};letter-spacing:-0.3px;white-space:nowrap;">Atlantis Utility</td>
          </tr></table>
        </td>
        <td align="right" valign="middle" style="vertical-align:middle;font-family:${C.font};font-size:13px;font-weight:500;color:${C.subtle};">${label}</td>
      </tr></table>
    </td></tr>
    ${rows}
    <tr><td style="padding:12px 44px 40px 44px;"></td></tr>
  </table>
  <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
    ${footer ? `<tr><td align="center" style="padding:24px 24px 0 24px;font-family:${C.font};font-size:13px;line-height:22px;color:${C.subtle};">${footer}</td></tr>` : ""}
    <tr><td align="center" style="padding:16px 24px 0 24px;font-family:${C.font};font-size:13px;line-height:22px;color:${C.subtle};">
      <span style="color:${C.ink};font-weight:700;">Atlantis Utility, Inc.</span><br>
      1445 Donlon Street, Suite 14, Ventura, CA 93003<br>
      <a href="tel:8056582329" style="color:${C.ink};text-decoration:none;font-weight:600;">805-658-2329</a>
      <span style="color:#d9cec6;">&nbsp;&nbsp;|&nbsp;&nbsp;</span>
      <a href="mailto:customers@atlantisutility.com" style="color:${C.ink};text-decoration:none;font-weight:600;">customers@atlantisutility.com</a>
      <span style="color:#d9cec6;">&nbsp;&nbsp;|&nbsp;&nbsp;</span>
      <a href="https://atlantisutility.com" style="color:${C.brand};text-decoration:none;font-weight:700;">atlantisutility.com</a>
    </td></tr>
  </table>
</td></tr>
</table></body></html>`).replace("<head>", `<head>${FONT_LINK}`);
}

/** The opening: a small amber line, a large title, and an optional lead sentence. */
export function emailHero({ eyebrow, title, lead }: { eyebrow?: string; title: string; lead?: string }): string {
  const C = EMAIL;
  return `<tr><td style="padding:44px 44px 28px 44px;font-family:${C.font};">
    ${eyebrow ? `<div style="font-size:15px;font-weight:600;color:${C.brand};margin:0 0 10px 0;">${eyebrow}</div>` : ""}
    <div style="font-size:32px;line-height:38px;font-weight:800;color:${C.ink};letter-spacing:-1px;margin:0 0 ${lead ? "14px" : "0"} 0;">${title}</div>
    ${lead ? `<div style="font-size:17px;line-height:27px;font-weight:600;color:${C.ink};letter-spacing:-0.2px;">${lead}</div>` : ""}
  </td></tr>`;
}

/** Body paragraphs at 16/27 (each item is already-escaped HTML). */
export function emailText(paragraphs: string[]): string {
  const C = EMAIL;
  const ps = paragraphs.filter(Boolean);
  if (!ps.length) return "";
  return `<tr><td style="padding:0 44px 8px 44px;font-family:${C.font};font-size:16px;line-height:27px;color:${C.body};">
    ${ps.map((p, i) => `<p style="margin:0 0 ${i === ps.length - 1 ? "16px" : "18px"} 0;">${p}</p>`).join("")}
  </td></tr>`;
}

/** A dark pill button. */
export function emailButton(href: string, text: string): string {
  const C = EMAIL;
  return `<tr><td style="padding:8px 44px 24px 44px;font-family:${C.font};">
    <a href="${href}" style="display:inline-block;background-color:${C.ink};color:#ffffff;text-decoration:none;font-size:15px;font-weight:700;padding:13px 24px;border-radius:999px;">${text}</a>
  </td></tr>`;
}

/** A white rounded list with dividers and an amber dot per item (each item is escaped HTML). */
export function emailList(items: string[]): string {
  const C = EMAIL;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#ffffff;border:1px solid ${C.line};border-radius:16px;">
    ${items.map((x, i) => `<tr><td style="padding:16px 22px;${i < items.length - 1 ? `border-bottom:1px solid ${C.soft};` : ""}font-family:${C.font};font-size:15px;line-height:22px;color:${C.ink};font-weight:600;"><span style="display:inline-block;width:6px;height:6px;border-radius:50%;background-color:${C.brand};margin-right:12px;vertical-align:middle;"></span>${x}</td></tr>`).join("")}
  </table>`;
}

/** A section: a bold heading, then the body. */
export function emailSection(label: string, body: string): string {
  if (!body) return "";
  const C = EMAIL;
  return `<tr><td style="padding:16px 44px 8px 44px;font-family:${C.font};"><div style="font-size:14px;font-weight:700;color:${C.ink};margin:0 0 14px 0;">${label}</div>${body}</td></tr>`;
}
