import { escapeHtml } from "@/lib/email/escape-html";

const stamp = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

export interface TranscriptEmailLine {
  /** Who spoke, as people read it (portal name, or the formatted number). */
  name: string;
  internal: boolean;
  /** Absolute URL of their avatar. */
  face: string;
  text: string;
  at: number;
  /** Groups a speaker's consecutive lines. */
  key: string;
}

/**
 * The transcript email, laid out like the portal: a white card on the warm
 * page, who spoke with their avatars, the summary, then the transcript in
 * turns. Tables and inline styles only, so mail clients keep the layout.
 */
export function transcriptEmailHtml({ lines, title, account, sender, note, summary }: {
  lines: TranscriptEmailLine[];
  title: string;
  account: string;
  sender: string;
  note: string;
  summary: { text: string; nextSteps: string[] } | null;
}): string {
  const C = { ink: "#1c1513", muted: "#6b5f59", subtle: "#8a7f79", line: "#efe4dc", soft: "#f6efea", brand: "#df3700", brandInk: "#b52d00", tint: "#fdeee6", canvas: "#faf6f3" };
  const font = "Manrope,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const heading = escapeHtml(title || "Call transcript");
  const speakers = [...new Map(lines.map((l) => [l.key, l])).values()];
  const length = lines.length ? stamp(lines[lines.length - 1].at) : "";

  const chip = (text: string, internal: boolean) =>
    `<span style="display:inline-block;margin-left:6px;padding:1px 8px;border-radius:999px;font-size:11px;font-weight:600;vertical-align:1px;${internal ? `background:${C.tint};color:${C.brandInk};` : `background:${C.soft};color:${C.muted};`}">${text}</span>`;

  const people_ = speakers.map((l) => `
    <td style="padding:0 16px 0 0;vertical-align:middle;">
      <table role="presentation" cellspacing="0" cellpadding="0"><tr>
        <td style="vertical-align:middle;"><img src="${l.face}" width="36" height="36" alt="" style="display:block;width:36px;height:36px;border-radius:50%;background:${C.soft};border:1px solid ${C.line};"></td>
        <td style="vertical-align:middle;padding-left:8px;font-size:13px;font-weight:700;color:${C.ink};white-space:nowrap;">${escapeHtml(l.name)}<br><span style="font-size:11px;font-weight:500;color:${C.subtle};">${l.internal ? "Your team" : "Caller"}</span></td>
      </tr></table>
    </td>`).join("");

  const summaryHtml = summary ? `
    <tr><td style="padding:0 28px 8px;">
      <div style="background:${C.canvas};border:1px solid ${C.line};border-radius:14px;padding:16px 18px;">
        <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${C.brandInk};">Summary</p>
        <p style="margin:0;font-size:14px;line-height:1.6;color:${C.ink};">${escapeHtml(summary.text)}</p>
        ${summary.nextSteps.length ? `
        <p style="margin:14px 0 6px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${C.muted};">Next steps</p>
        <ul style="margin:0;padding-left:18px;font-size:14px;line-height:1.6;color:${C.ink};">${summary.nextSteps.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>` : ""}
      </div>
    </td></tr>` : "";

  // One block per turn: the face and name once, then each line with its time.
  let rows = "";
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const first = i === 0 || lines[i - 1].key !== l.key;
    rows += `
      <tr>
        <td width="44" style="width:44px;vertical-align:top;padding:${first ? "14px" : "2px"} 0 0 0;">${first ? `<img src="${l.face}" width="32" height="32" alt="" style="display:block;width:32px;height:32px;border-radius:50%;background:${C.soft};border:1px solid ${C.line};">` : ""}</td>
        <td style="vertical-align:top;padding:${first ? "14px" : "2px"} 0 2px 0;">
          ${first ? `<div style="font-size:13px;font-weight:700;color:${C.ink};margin:0 0 2px;">${escapeHtml(l.name)}${chip(l.internal ? "Your team" : "Caller", l.internal)}</div>` : ""}
          <div style="font-size:14px;line-height:1.6;color:${C.ink};">${escapeHtml(l.text)}</div>
        </td>
        <td width="48" align="right" style="width:48px;vertical-align:top;padding:${first ? "16px" : "4px"} 0 0 8px;font-size:12px;color:${C.subtle};white-space:nowrap;">${stamp(l.at)}</td>
      </tr>`;
  }

  const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;background:${C.canvas};">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${C.canvas};font-family:${font};">
  <tr><td align="center" style="padding:28px 12px;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;">
    <tr><td style="padding:0 4px 14px;font-size:15px;font-weight:800;color:${C.ink};letter-spacing:-.01em;">Atlantis Utility <span style="font-weight:500;color:${C.subtle};font-size:13px;">Portal</span></td></tr>
    <tr><td style="background:#ffffff;border:1px solid ${C.line};border-radius:18px;overflow:hidden;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
        <tr><td style="height:4px;background:${C.brand};font-size:0;line-height:0;">&nbsp;</td></tr>
        <tr><td style="padding:26px 28px 6px;">
          <p style="margin:0 0 6px;font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:${C.brand};">${escapeHtml(account || "Call transcript")}</p>
          <h1 style="margin:0 0 6px;font-size:24px;line-height:1.25;font-weight:800;letter-spacing:-.02em;color:${C.ink};">${heading}</h1>
          <p style="margin:0;font-size:13px;color:${C.muted};">Shared by ${escapeHtml(sender)}${length ? ` &middot; ${length} long` : ""} &middot; ${lines.length} lines</p>
        </td></tr>
        <tr><td style="padding:18px 28px 18px;">
          <table role="presentation" cellspacing="0" cellpadding="0"><tr>${people_}</tr></table>
        </td></tr>
        ${note ? `<tr><td style="padding:0 28px 18px;"><div style="border-left:3px solid ${C.brand};padding:4px 0 4px 14px;font-size:14px;line-height:1.6;color:${C.ink};">${escapeHtml(note).replace(/\n/g, "<br>")}</div></td></tr>` : ""}
        ${summaryHtml}
        <tr><td style="padding:12px 28px 0;"><div style="border-top:1px solid ${C.line};padding-top:16px;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${C.muted};">Transcript</div></td></tr>
        <tr><td style="padding:0 28px 24px;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">${rows}</table></td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:16px 8px 0;font-size:12px;line-height:1.5;color:${C.subtle};text-align:center;">Written automatically, so it may contain mistakes. Reply to this email to reach ${escapeHtml(sender)}.</td></tr>
  </table>
  </td></tr>
</table></body></html>`;
  return html;
}
