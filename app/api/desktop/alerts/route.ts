import { NextResponse, type NextRequest } from "next/server";
import { ApiAuthError, requirePageAccess } from "@/lib/api-auth";
import { allows, currentViewer, loadRules } from "@/lib/messages/access";
import { getMessageSessions, isConfigured } from "@/lib/ringlogix";
import { normalizeSession, dedupeConversations, type RawMessageSession } from "@/lib/ringlogix-messages";
import { tenantDomain } from "@/lib/tenancy";
import { snapshot } from "@/lib/snapshots";
import { loadCalls, loadVoicemails, type CallRecord } from "@/lib/inbox";
import { callerSeesAllCalls } from "@/lib/call-access";
import { extensionFor } from "@/lib/phone";
import { formatPhone } from "@/lib/utils";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface Alert { id: string; kind: "text" | "voicemail" | "missed"; title: string; body: string; url: string; at: number }

/**
 * What the desktop app notifies about (desktop/, components/native/DesktopBridge):
 * new texts, voicemails and missed calls since `since` (ms), under the same
 * rules as Messages and Activity, plus the unread count for the app badge.
 * Each half that the caller can't see, or that fails, is simply left out.
 */
export async function GET(req: NextRequest) {
  const since = Number(req.nextUrl.searchParams.get("since")) || Date.now() - 60_000;
  // The portal's own text pop-ups (components/native/MessageAlerts) only need texts.
  const textsOnly = req.nextUrl.searchParams.get("only") === "texts";
  const alerts: Alert[] = [];
  let unread: number | null = null;
  try {
    if (!isConfigured()) return NextResponse.json({ now: Date.now(), unread: 0, alerts });
    const domain = await tenantDomain();

    // Texts: the mailbox in one cached read, as the unread badge reads it.
    try {
      const viewer = await currentViewer();
      const rules = await loadRules(viewer.accountId);
      const rows = ((await getMessageSessions(domain, "*")) ?? []) as RawMessageSession[];
      const convs = dedupeConversations(
        rows.map(normalizeSession).filter((c) => c.sessionId && (c.lastMessage || c.hasMedia)),
      ).filter((c) => allows(rules.get(c.sessionId), viewer, c));
      unread = convs.filter((c) => c.unread).length;
      for (const c of convs) {
        if (!c.unread || !c.theirTurn || c.lastAt <= since) continue;
        const who = c.name || (c.remoteExtension ? `Ext ${c.remoteExtension}` : c.isGroup ? "Group text" : formatPhone(c.remote) || "New text");
        alerts.push({
          id: `text:${c.sessionId}:${c.lastAt}`, kind: "text", title: who,
          body: c.lastMessage || "Sent a picture", url: `/messages?session=${encodeURIComponent(c.sessionId)}`, at: c.lastAt,
        });
      }
    } catch (err) {
      if (!(err instanceof ApiAuthError)) console.error("[desktop:alerts] texts", err);
    }

    // Voicemails and missed calls: Activity's rules (everyone's, or your own extension's).
    if (!textsOnly) try {
      const actor = await requirePageAccess("/inbox");
      const all = await callerSeesAllCalls();
      const mine = all ? null : await extensionFor(actor.accountId, actor.email);
      if (all || mine) {
        const [vms, calls] = await Promise.allSettled([
          snapshot(actor.accountId, "voicemails", { freshMs: 60_000, staleMs: 30 * 60_000 }, () => loadVoicemails(domain)).then((x) => x.data),
          loadCalls(domain, 1, 100),
        ]);
        if (vms.status === "fulfilled") {
          for (const v of vms.value) {
            if (v.at <= since || (!all && v.user !== mine)) continue;
            const who = v.fromName || (v.fromExtension ? `Ext ${v.fromExtension}` : formatPhone(v.fromNumber)) || "Unknown caller";
            alerts.push({
              id: `vm:${v.user}:${v.id}`, kind: "voicemail", title: `Voicemail from ${who}`,
              body: v.transcription ? v.transcription.slice(0, 140) : `${Math.max(1, Math.round(v.durationSec))}s message`,
              url: "/inbox", at: v.at,
            });
          }
        }
        if (calls.status === "fulfilled") {
          const onMine = (c: CallRecord) => [c.toExtension, c.transfer?.to].includes(mine ?? "");
          for (const c of calls.value) {
            if (c.at <= since || c.direction !== "in" || c.answered || c.voicemail || c.featureCode) continue;
            if (!all && !onMine(c)) continue;
            const who = c.fromName || formatPhone(c.fromNumber) || "Unknown caller";
            alerts.push({ id: `missed:${c.id}`, kind: "missed", title: "Missed call", body: who, url: "/inbox", at: c.at });
          }
        }
      }
    } catch (err) {
      if (!(err instanceof ApiAuthError)) console.error("[desktop:alerts] calls", err);
    }

    alerts.sort((a, b) => a.at - b.at);
    return NextResponse.json({ now: Date.now(), unread, alerts: alerts.slice(-10) });
  } catch (err) {
    if (err instanceof ApiAuthError) return NextResponse.json({ error: err.message }, { status: err.status });
    console.error("[desktop:alerts]", err);
    return NextResponse.json({ error: "Couldn't check for new activity." }, { status: 500 });
  }
}
