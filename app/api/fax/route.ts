import { NextResponse } from "next/server";
import { ApiAuthError, requirePageAccess } from "@/lib/api-auth";
import { FaxError, listFaxes, sendFax } from "@/lib/fax";
import { getErrorMessage } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

function refuse(err: unknown) {
  if (err instanceof ApiAuthError || err instanceof FaxError) return NextResponse.json({ error: err.message }, { status: err.status });
  return NextResponse.json({ error: getErrorMessage(err, "Fax isn't answering.") }, { status: 502 });
}

/** This account's faxes, in and out: ?days=7|30|90 (default 30), newest first. */
export async function GET(req: Request) {
  try {
    const actor = await requirePageAccess("/fax");
    const days = [7, 30, 90].includes(Number(new URL(req.url).searchParams.get("days"))) ? Number(new URL(req.url).searchParams.get("days")) : 30;
    return NextResponse.json({ days, ...(await listFaxes(actor.accountId, days)) });
  } catch (err) {
    return refuse(err);
  }
}

/** Send a fax: multipart with from, to (repeated), cover, toName, subject, message and files. */
export async function POST(req: Request) {
  try {
    const actor = await requirePageAccess("/fax");
    const form = await req.formData();
    const files = form.getAll("files").filter((f): f is File => typeof f === "object" && f !== null && "arrayBuffer" in f && (f as File).size > 0);
    const { id } = await sendFax(actor, {
      from: String(form.get("from") ?? ""),
      to: form.getAll("to").map(String).filter(Boolean),
      files,
      cover: form.get("cover") === "1",
      toName: String(form.get("toName") ?? ""),
      subject: String(form.get("subject") ?? ""),
      message: String(form.get("message") ?? ""),
    });
    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return refuse(err);
  }
}
