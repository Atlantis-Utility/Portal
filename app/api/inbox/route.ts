import { snapshot } from "@/lib/snapshots";
import { NextResponse } from "next/server";
import { tenantDomain } from "@/lib/tenancy";
import { ApiAuthError, requirePageAccess } from "@/lib/api-auth";
import { isConfigured } from "@/lib/ringlogix";
import { ringlogixFailure } from "@/lib/ringlogix-response";
import { loadCalls, loadVoicemails, type CallRecord } from "@/lib/inbox";
import { callerSeesAllCalls } from "@/lib/call-access";
import { extensionFor } from "@/lib/phone";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Voicemails and recent calls for the Inbox. Texts aren't here: the page
 * reads them from the Messages list, which already applies who-can-see-what.
 *
 * Either half failing leaves the other standing, with a note saying which.
 */
export async function GET() {
  try {
    const actor = await requirePageAccess("/inbox");
    if (!isConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
    const domain = await tenantDomain();
    // Everyone's calls need the "every extension" permission (administrators
    // hold it); otherwise only the caller's own extension's, decided here so
    // nobody else's ever reaches the browser.
    const all = await callerSeesAllCalls();
    const mine = all ? null : await extensionFor(actor.accountId, actor.email);
    // Every mailbox takes ~10 s to read, so the saved copy answers and a fresh
    // one loads behind it; calls are one quick read and stay live.
    const [voicemails, calls] = await Promise.allSettled([
      snapshot(actor.accountId, "voicemails", { freshMs: 60_000, staleMs: 30 * 60_000 }, () => loadVoicemails(domain)).then((x) => x.data),
      loadCalls(domain),
    ]);
    if (voicemails.status === "rejected" && calls.status === "rejected") return ringlogixFailure(voicemails.reason);
    const vms = voicemails.status === "fulfilled" ? voicemails.value : [];
    const cs = calls.status === "fulfilled" ? calls.value : [];
    const onMine = (c: CallRecord) => Boolean(mine) && [c.fromExtension, c.toExtension, c.transfer?.to, c.transfer?.by].includes(mine!);
    return NextResponse.json({
      scope: all ? "all" : "mine",
      extension: mine,
      voicemails: all ? vms : vms.filter((v) => mine && v.user === mine),
      calls: all ? cs : cs.filter(onMine),
      unavailable: [
        ...(voicemails.status === "rejected" ? ["voicemail"] : []),
        ...(calls.status === "rejected" ? ["calls"] : []),
      ],
    });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    return ringlogixFailure(err);
  }
}
