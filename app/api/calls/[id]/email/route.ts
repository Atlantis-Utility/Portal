import { NextResponse, type NextRequest } from "next/server";
import { ApiAuthError, requireEmployee } from "@/lib/api-auth";
import { callDetail } from "@/lib/call-intel";
import { requireCallAccess } from "@/lib/call-access";
import { isEmailConfigured, sendEmail } from "@/lib/email/resend";
import { formatPhone } from "@/lib/utils";
import { ringlogixFailure } from "@/lib/ringlogix-response";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { appOrigin } from "@/lib/app-origin";
import { avatarIdFor } from "@/lib/avatars";
import { transcriptEmailHtml } from "@/lib/email/transcript-email";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const EMAIL = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const MAX_TO = 5;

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

    // Our people with the faces they have in the portal: matched by the
    // extension that spoke (phone_extensions), then by name. Images are
    // absolute links to the portal's own avatars, which email can load.
    const db = createServiceRoleClient();
    const [{ data: owners }, { data: people }] = await Promise.all([
      db.from("phone_extensions").select("email, extension").eq("account_id", actor.accountId),
      db.from("employees").select("name, email, data").eq("account_id", actor.accountId),
    ]);
    const byExt = new Map((owners ?? []).map((r) => [String(r.extension), String(r.email).toLowerCase()]));
    const byEmail = new Map((people ?? []).map((p) => [String(p.email ?? "").toLowerCase(), p]));
    const byName = new Map((people ?? []).map((p) => [String(p.name ?? "").trim().toLowerCase(), p]));
    const origin = appOrigin(req);
    const personOf = (l: (typeof lines)[number]) => {
      if (!l.internal) return null;
      const email = l.ext ? byExt.get(l.ext) : undefined;
      return (email && byEmail.get(email)) || byName.get(l.speaker.trim().toLowerCase()) || null;
    };
    const who = (l: (typeof lines)[number]) => {
      const p = personOf(l);
      if (p?.name) return String(p.name);
      return l.internal || !/^\d{7,}$/.test(l.speaker) ? l.speaker : formatPhone(l.speaker);
    };
    const face = (l: (typeof lines)[number]) => {
      if (!l.internal) return `${origin}/avatars/caller.png`;
      const p = personOf(l);
      const d = (p?.data ?? {}) as { avatar?: string; gender?: string };
      return `${origin}/avatars/${avatarIdFor({ avatar: d.avatar, gender: d.gender, email: p?.email ?? (l.ext ? byExt.get(l.ext) : null), name: l.speaker })}.png`;
    };

    const html = transcriptEmailHtml({
      lines: lines.map((l) => ({ name: who(l), internal: l.internal, face: face(l), text: l.text, at: l.at, key: l.speaker })),
      title,
      account: actor.accountName || "",
      sender: actor.name || actor.email,
      note,
      summary: detail.summary ? { text: detail.summary.summary, nextSteps: detail.summary.nextSteps } : null,
    });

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
