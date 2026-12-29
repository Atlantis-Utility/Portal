import { NextRequest, NextResponse } from "next/server";
import { tenantDomain } from "@/lib/tenancy";
import { allows, currentViewer, loadRules } from "@/lib/messages/access";
import { ApiAuthError } from "@/lib/api-auth";
import { getMessages, getMessageSessions, isConfigured } from "@/lib/ringlogix";
import { ringlogixFailure } from "@/lib/ringlogix-response";
import { withCache } from "@/lib/server-cache";
import { normalizeMessage, normalizeSession, type RawMessage, type RawMessageSession } from "@/lib/ringlogix-messages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Searches the words inside every text conversation this person may see.
 *
 * The phone system only hands out messages one conversation at a time (a
 * read without a session id is refused, and the "*" that lists every
 * session doesn't work here), so each thread is read once and kept, keyed
 * by when its latest message arrived: a thread is read again only after it
 * gets a new message. Reads go three at a time, the pace the phone system
 * accepts without answering 429.
 *
 * GET ?q=words   -> { hits: { [sessionId]: { snippet, at, count } }, partial }
 * GET ?warm=1    -> reads whatever isn't kept yet, so the first real search
 *                   is instant (Messages calls this when it opens).
 */
const CONCURRENCY = 3;
/** How long a thread's text is kept; it's re-read anyway when it changes. */
const KEEP_MS = 6 * 60 * 60_000;
/** A search answers within this, with whatever has been read so far. */
const BUDGET_MS = 20_000;

type Line = { text: string; at: number };

function threadText(domain: string, user: string, session: string, lastAt: number): Promise<Line[]> {
  return withCache(`msgsearch:${domain}:${user}:${session}:${lastAt}`, KEEP_MS, async () => {
    const rows = ((await getMessages(domain, user, session)) ?? []) as RawMessage[];
    return rows.map((r) => normalizeMessage(r)).filter((m) => m.text).map((m) => ({ text: m.text, at: m.at }));
  });
}

/** A short piece of the message around the first match. */
function snippetOf(text: string, needle: string): string {
  const i = text.toLowerCase().indexOf(needle);
  const start = Math.max(0, i - 40);
  const end = Math.min(text.length, i + needle.length + 60);
  return `${start > 0 ? "…" : ""}${text.slice(start, end).replace(/\s+/g, " ").trim()}${end < text.length ? "…" : ""}`;
}

export async function GET(req: NextRequest) {
  if (!isConfigured()) return NextResponse.json({ error: "not_configured" }, { status: 503 });
  let viewer: Awaited<ReturnType<typeof currentViewer>>;
  try {
    viewer = await currentViewer();
  } catch (denied) {
    if (denied instanceof ApiAuthError) return NextResponse.json({ error: denied.message }, { status: denied.status });
    return ringlogixFailure(denied);
  }
  const domain = await tenantDomain();
  if (!domain || !viewer) return NextResponse.json({ hits: {}, partial: false });

  const q = (req.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 100);
  const warm = req.nextUrl.searchParams.get("warm") === "1";
  if (!warm && q.length < 2) return NextResponse.json({ hits: {}, partial: false });

  try {
    const [rows, rules] = await Promise.all([
      getMessageSessions(domain, "*") as Promise<RawMessageSession[] | null>,
      loadRules(viewer.accountId),
    ]);
    // Only conversations this person may open (restricted ones included
    // only when they're shared with them), newest first so the likeliest
    // matches are read first.
    const convs = (rows ?? [])
      .map(normalizeSession)
      .filter((c) => c.sessionId && (c.lastMessage || c.hasMedia) && allows(rules.get(c.sessionId), viewer, c))
      .sort((a, b) => b.lastAt - a.lastAt);

    const hits: Record<string, { snippet: string; at: number; count: number }> = {};
    const started = Date.now();
    let cursor = 0;
    let partial = false;
    const workers = Array.from({ length: Math.min(CONCURRENCY, convs.length) }, async () => {
      for (;;) {
        if (Date.now() - started > BUDGET_MS) { partial = cursor < convs.length; return; }
        const c = convs[cursor++];
        if (!c) return;
        try {
          const lines = await threadText(domain, c.user, c.sessionId, c.lastAt);
          if (warm || !q) continue;
          const matches = lines.filter((l) => l.text.toLowerCase().includes(q));
          if (matches.length) {
            const latest = matches.reduce((x, y) => (y.at > x.at ? y : x));
            hits[c.sessionId] = { snippet: snippetOf(latest.text, q), at: latest.at, count: matches.length };
          }
        } catch {
          // One thread refusing doesn't spoil the search.
        }
      }
    });
    await Promise.all(workers);
    return NextResponse.json({ hits, partial, searched: Math.min(cursor, convs.length), total: convs.length });
  } catch (err) {
    return ringlogixFailure(err);
  }
}
