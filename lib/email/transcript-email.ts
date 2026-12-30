import { escapeHtml } from "@/lib/email/escape-html";
import { EMAIL, emailHero, emailShell } from "@/lib/email/theme";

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
 * The transcript email, in the Atlantis email look (lib/email/theme.ts): who
 * spoke with their avatars, the summary, then the transcript in turns.
 */
export function transcriptEmailHtml({ lines, title, account, sender, note, summary }: {
  lines: TranscriptEmailLine[];
  title: string;
  account: string;
  sender: string;
  note: string;
  summary: { text: string; nextSteps: string[] } | null;
}): string {
  const C = EMAIL;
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
    <tr><td style="padding:0 44px 24px 44px;font-family:${C.font};">
      <div style="background-color:#ffffff;border:1px solid ${C.line};border-radius:16px;padding:18px 22px;">
        <p style="margin:0 0 8px;font-size:14px;font-weight:700;color:${C.ink};">Summary</p>
        <p style="margin:0;font-size:15px;line-height:24px;color:${C.body};">${escapeHtml(summary.text)}</p>
        ${summary.nextSteps.length ? `
        <p style="margin:16px 0 8px;font-size:14px;font-weight:700;color:${C.ink};">Next steps</p>
        <ul style="margin:0;padding-left:18px;font-size:15px;line-height:24px;color:${C.body};">${summary.nextSteps.map((x) => `<li>${escapeHtml(x)}</li>`).join("")}</ul>` : ""}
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
          ${first ? `<div style="font-size:14px;font-weight:700;color:${C.ink};margin:0 0 2px;">${escapeHtml(l.name)}${chip(l.internal ? "Your team" : "Caller", l.internal)}</div>` : ""}
          <div style="font-size:15px;line-height:24px;color:${C.body};">${escapeHtml(l.text)}</div>
        </td>
        <td width="48" align="right" style="width:48px;vertical-align:top;padding:${first ? "16px" : "4px"} 0 0 8px;font-size:12px;color:${C.subtle};white-space:nowrap;">${stamp(l.at)}</td>
      </tr>`;
  }

  const body = `
    ${emailHero({ eyebrow: escapeHtml(account || "Call transcript"), title: heading, lead: `Shared by ${escapeHtml(sender)}${length ? ` &middot; ${length} long` : ""} &middot; ${lines.length} lines` })}
    <tr><td style="padding:0 44px 24px 44px;font-family:${C.font};">
      <table role="presentation" cellspacing="0" cellpadding="0"><tr>${people_}</tr></table>
    </td></tr>
    ${note ? `<tr><td style="padding:0 44px 24px 44px;font-family:${C.font};"><div style="border-left:3px solid ${C.brand};padding:4px 0 4px 16px;font-size:16px;line-height:27px;color:${C.body};">${escapeHtml(note).replace(/\n/g, "<br>")}</div></td></tr>` : ""}
    ${summaryHtml}
    <tr><td style="padding:16px 44px 0 44px;font-family:${C.font};"><div style="font-size:14px;font-weight:700;color:${C.ink};">Transcript</div></td></tr>
    <tr><td style="padding:0 44px 8px 44px;font-family:${C.font};"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;">${rows}</table></td></tr>`;
  return emailShell({ rows: body, label: "Call transcript", footer: `Written automatically, so it may contain mistakes. Reply to this email to reach ${escapeHtml(sender)}.` });
}
