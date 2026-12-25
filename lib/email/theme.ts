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

/** The page, wordmark, card and footer around an email's own rows (`<tr>`s, padded 28px). */
export function emailShell({ rows, footer }: { rows: string; footer: string }): string {
  const C = EMAIL;
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:${C.canvas};">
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
</table></body></html>`;
}

/** A section: a rule, a small uppercase heading, then the body. */
export function emailSection(label: string, body: string): string {
  if (!body) return "";
  const C = EMAIL;
  return `<tr><td style="padding:6px 28px 18px;"><div style="border-top:1px solid ${C.line};padding-top:16px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${C.muted};margin:0 0 10px;">${label}</div>${body}</td></tr>`;
}
