import { NextResponse, type NextRequest } from "next/server";
import { requireAdmin, requireTeammate, ApiAuthError } from "@/lib/api-auth";
import { extensionFor } from "@/lib/phone";
import { assignSms, listSms } from "@/lib/pbx/texting";
import { listNumbers } from "@/lib/pbx/numbers";
import { PbxError } from "@/lib/pbx/guard";
import { recordEvent } from "@/lib/portal-events";
import { getErrorMessage } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The account's texting numbers, for Edit Profile (administrators only):
 * GET lists them with where each one's texts go now; PUT { email, number }
 * routes a number's texts to that person's extension in the phone system,
 * through pbxWrite (read, write, read back, logged, undoable).
 */

function fail(err: unknown) {
  if (err instanceof ApiAuthError || err instanceof PbxError) return NextResponse.json({ error: err.message }, { status: err.status });
  const message = getErrorMessage(err, "The phone system didn't answer.");
  console.error("[messages:numbers]", message);
  return NextResponse.json({ error: message }, { status: 500 });
}

export async function GET(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    const email = (req.nextUrl.searchParams.get("email") ?? "").trim().toLowerCase();
    if (email) await requireTeammate(admin, { email });
    const [sms, named, extension] = await Promise.all([
      listSms(admin.domain),
      listNumbers(admin.domain).catch(() => []),
      email ? extensionFor(admin.accountId, email).catch(() => null) : Promise.resolve(null),
    ]);
    const label = new Map(named.map((n) => [String(n.number).replace(/\D/g, "").slice(-10), n.label || ""] as const));
    return NextResponse.json({
      extension,
      numbers: sms.map((n) => ({
        number: n.number,
        label: label.get(n.number.replace(/\D/g, "").slice(-10)) || "",
        goesTo: n.application === "callqueue" ? `queue ${n.dest}` : n.dest ? `extension ${n.dest}` : "",
        dest: n.application === "user" ? n.dest : "",
      })),
    });
  } catch (err) {
    return fail(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const admin = await requireAdmin();
    const body = (await req.json().catch(() => ({}))) as { email?: string; number?: string };
    const email = String(body.email ?? "").trim().toLowerCase();
    const number = String(body.number ?? "").replace(/\D/g, "");
    if (!email || !number) return NextResponse.json({ error: "Whose number, and which one?" }, { status: 400 });
    const person = await requireTeammate(admin, { email });
    const extension = await extensionFor(admin.accountId, email);
    if (!extension) return NextResponse.json({ error: "Give them an extension first: texts go to an extension." }, { status: 400 });
    const after = await assignSms(
      { accountId: admin.accountId, accountName: admin.accountName, domain: admin.domain, by: admin.email },
      number,
      { application: "user", dest: extension },
    );
    await recordEvent({
      accountId: admin.accountId,
      kind: "access.changed",
      title: `Texts to ${number} now go to ${person.name || email}`,
      detail: `Extension ${extension}`,
      actor: { email: admin.email, name: admin.name },
    });
    return NextResponse.json({ ok: true, number: after.number, extension });
  } catch (err) {
    return fail(err);
  }
}
