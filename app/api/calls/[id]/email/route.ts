import { NextResponse, type NextRequest } from "next/server";
import { ApiAuthError, requireEmployee } from "@/lib/api-auth";
import { callDetail } from "@/lib/call-intel";
import { requireCallAccess } from "@/lib/call-access";
import { isEmailConfigured, sendEmail } from "@/lib/email/resend";
import { escapeHtml } from "@/lib/email/escape-html";
import { formatPhone } from "@/lib/utils";
import { ringlogixFailure } from "@/lib/ringlogix-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const MAX_TO = 5;
const stamp = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

/**
 * Emails one call's transcript (and its summary, when there is one) to the
 * sender or anyone they name. Same access rule as reading the call: whoever
 * may open it may send it on.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireEmployee();
    const { id } = await params;
    if (!/^[0-9a-f]{20,64}$/i.test(id)) return NextResponse.json({ error: "Which call?" }, { status: 400 });
    if (!isEmailConfigured()) return NextResponse.json({ error: "Email isn't set up for the portal yet." }, { status: 503 });

    const body = (await req.json().catch(() => ({}))) as { to?: unknown; note?: unknown; title?: unknown };
    const to = [...new Set((Array.isArray(body.to) ? body.to : [body.to])
      .filter((t): t is string => typeof t === "string")
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean))];
    if (!to.length) return NextResponse.json({ error: "Who should get it?" }, { status: 400 });
    if (to.length > MAX_TO) return NextResponse.json({ error: `Up to ${MAX_TO} people at a time.` }, { status: 400 });
    const bad = to.find((t) => !EMAIL.test(t));
    if (bad) return NextResponse.json({ error: `"${bad}" isn't an email address.` }, { status: 400 });
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 1000) : "";
    const title = typeof body.title === "string" ? body.title.trim().slice(0, 120) : "";

    const detail = await callDetail(actor.domain, id, actor.accountId);
    if (!detail) return NextResponse.json({ error: "That call isn't in the phone system's records." }, { status: 404 });
    await requireCallAccess(detail.extensions);
    const lines = detail.transcript?.lines ?? [];
    if (!lines.length) return NextResponse.json({ error: "This call has no transcript to send." }, { status: 409 });

    const from = escapeHtml(actor.name || actor.email);
    const heading = escapeHtml(title || "Call transcript");
    const who = (l: (typeof lines)[number]) =>
      l.internal || !/^\d{7,}$/.test(l.speaker) ? l.speaker : formatPhone(l.speaker);

    const summary = detail.summary
      ? `
      <div style="background:#fcf7f4;border:1px solid #efe4dc;border-radius:12px;padding:16px 18px;margin:0 0 24px;">
        <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#b52d00;">Summary</p>
        <p style="margin:0;font-size:14px;line-height:1.55;">${escapeHtml(detail.summary.summary)}</p>
        ${detail.summary.nextSteps.length ? `
        <p style="margin:14px 0 6px;font-size:12px;font-weight:700;color:#6b5f59;">Next steps</p>
        <ul style="margin:0;padding-left:18px;font-size:14px;line-height:1.55;">
          ${detail.summary.nextSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join("")}
        </ul>` : ""}
      </div>`
      : "";

    const rows = lines.map((l) => `
        <tr>
          <td style="vertical-align:top;padding:8px 12px 8px 0;font-size:12px;color:#8a7f79;white-space:nowrap;font-variant-numeric:tabular-nums;">${stamp(l.at)}</td>
          <td style="vertical-align:top;padding:8px 0;border-bottom:1px solid #f1ebe7;">
            <div style="font-size:13px;font-weight:700;color:${l.internal ? "#b52d00" : "#1c1513"};">${escapeHtml(who(l))}</div>
            <div style="font-size:14px;line-height:1.5;color:#1c1513;">${escapeHtml(l.text)}</div>
          </td>
        </tr>`).join("");

    const html = `
    <div style="font-family:Manrope,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;max-width:640px;margin:0 auto;color:#1c1513;">
      <p style="margin:0 0 4px;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#df3700;">${escapeHtml(actor.accountName || "Atlantis Portal")}</p>
      <h1 style="margin:0 0 6px;font-size:22px;line-height:1.3;">${heading}</h1>
      <p style="margin:0 0 20px;font-size:13px;color:#6b5f59;">Sent by ${from} from the Atlantis Portal.</p>
      ${note ? `<p style="margin:0 0 20px;font-size:14px;line-height:1.55;border-left:3px solid #df3700;padding:2px 0 2px 12px;">${escapeHtml(note).replace(/\n/g, "<br>")}</p>` : ""}
      ${summary}
      <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#6b5f59;">Transcript</p>
      <table role="presentation" cellspacing="0" cellpadding="0" style="width:100%;border-collapse:collapse;">${rows}</table>
      <p style="margin:24px 0 0;font-size:12px;color:#8a7f79;">This transcript was written automatically and may contain mistakes.</p>
    </div>`;

    await sendEmail({ to, subject: title ? `Transcript: ${title}` : "Call transcript", html, replyTo: actor.email });
    return NextResponse.json({ ok: true, sent: to.length });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    if (err instanceof Error && err.message.startsWith("Resend send failed")) {
      console.error("[calls:email]", err.message);
      return NextResponse.json({ error: "The email couldn't be sent. Try again in a moment." }, { status: 502 });
    }
    return ringlogixFailure(err);
  }
}
