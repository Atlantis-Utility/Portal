"use client";

import Link from "next/link";

import { useCallback, useEffect, useMemo, useState } from "react";
import { usePolling } from "@/lib/use-polling";
import { useRouter, useSearchParams } from "next/navigation";
import Header from "@/components/layout/Header";
import TaskDetailDrawer from "@/components/tasks/TaskDetailDrawer";
import OutlookEventDetailDrawer, { type OutlookEvent, resolveEventCompany } from "@/components/tasks/OutlookEventDetailDrawer";
import { outlookLocalDay, outlookTimeRange } from "@/lib/outlook-time";
import { subscribeTasks, updateTask, removeTask } from "@/lib/db/tasks";
import type { KanbanCard } from "@/components/tasks/AddTaskDrawer";
import { ChevronLeft, ChevronRight, Users, Building2, Pencil, Tag } from "lucide-react";
import { useMessageTags } from "@/lib/use-message-tags";
import { TagChips, TagPicker } from "@/components/ui/TagPicker";
import { ManageTagsButton } from "@/components/messages/ManageTags";
import { useToast } from "@/lib/toast";

const MS_LOGO = (
  <svg width="12" height="12" viewBox="0 0 18 18" fill="none" aria-hidden><rect x="1" y="1" width="7.5" height="7.5" fill="#F25022"/><rect x="9.5" y="1" width="7.5" height="7.5" fill="#7FBA00"/><rect x="1" y="9.5" width="7.5" height="7.5" fill="#00A4EF"/><rect x="9.5" y="9.5" width="7.5" height="7.5" fill="#FFB900"/></svg>
);

const NO_COMPANY_LABEL = "Atlantis Utility";

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function ymd(d: Date): string {
  return d.toISOString().slice(0, 10);
}

// Extract YYYY-MM-DD from an Outlook event start string (same rule the Tasks
// page's calendar view uses, so both stay consistent).

// Full "10:00 AM – 10:30 AM" time range for the Today panel, where there's
// room to show it properly (unlike the month-grid cells, which stay time-free
// to keep every day's row list compact and scannable).
function formatMeetingTimeRange(time?: string, duration?: number): string {
  if (!time) return "";
  const [h, m] = time.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return "";
  const start = new Date();
  start.setHours(h, m, 0, 0);
  const startLabel = start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  if (!duration) return startLabel;
  const end = new Date(start.getTime() + duration * 60_000);
  const endLabel = end.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${startLabel} – ${endLabel}`;
}


export default function CalendarPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [outlookBanner, setOutlookBanner] = useState<"connected" | "error" | null>(null);
  // Painted from the last visit's copy while the live list arrives. Safe to
  // read during the first render: AuthGuard means this never hydrates.
  const [cards, setCards] = useState<KanbanCard[]>(() => {
    try { return JSON.parse(localStorage.getItem("sc:tasks") ?? "[]"); } catch { return []; }
  });
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d;
  });
  const [selectedCard, setSelectedCard] = useState<KanbanCard | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [selectedDate, setSelectedDate] = useState(() => ymd(new Date()));
  const toast = useToast();
  const { byKey } = useMessageTags();
  // Tags on days ("day:YYYY-MM-DD", the team's) and on your Outlook meetings
  // ("outlook:<id>"); portal meetings keep theirs on the task card.
  const [calTags, setCalTags] = useState<Record<string, string[]>>({});
  const [calTagsSetup, setCalTagsSetup] = useState("");
  // Which day or meeting has its tag picker open in the side panel.
  const [tagging, setTagging] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/calendar/tags", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => { if (live && b) { setCalTags(b.tags ?? {}); setCalTagsSetup(b.setup ?? ""); } })
      .catch(() => {});
    return () => { live = false; };
  }, []);
  async function saveCalTags(key: string, tags: string[]) {
    const before = calTags[key] ?? [];
    setCalTags((m) => ({ ...m, [key]: tags }));
    const res = await fetch("/api/calendar/tags", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, tags }),
    }).catch(() => null);
    if (res?.ok) return;
    setCalTags((m) => ({ ...m, [key]: before }));
    const b = await res?.json().catch(() => ({}));
    toast.error((b as { error?: string })?.error ?? "Couldn't save the tags.");
  }
  /** The colour an event takes: its first tag's, else the default for its kind. */
  const tone = (tags: string[] | undefined, fallback: string) => {
    const t = (tags ?? []).map((k) => byKey[k]).find(Boolean);
    return t ? t.className : fallback;
  };

  const outlookParam = searchParams.get("outlook");
  const [outlookConnected, setOutlookConnected] = useState(
    () => outlookParam === "connected" || document.cookie.includes("outlook_connected=1"),
  );
  const [outlookEvents, setOutlookEvents] = useState<OutlookEvent[]>([]);
  const [selectedOutlookEvent, setSelectedOutlookEvent] = useState<OutlookEvent | null>(null);
  const [outlookDetailOpen, setOutlookDetailOpen] = useState(false);

  // Meetings live in the same "tasks" table as everything else on the Tasks
  // board and the dashboard's Today's Schedule tab — this subscription shares
  // the same realtime channel, so a meeting created/edited/deleted here shows
  // up there immediately, and vice versa.
  useEffect(() => {
    const unsub = subscribeTasks((cs) => {
      setCards(cs);
      try { localStorage.setItem("sc:tasks", JSON.stringify(cs)); } catch {}
    });
    return unsub;
  }, []);

  // Microsoft/Outlook connects automatically on sign-in (see lib/auth-context.tsx),
  // so this page just checks the same cookie the Tasks page checks — no manual
  // "Connect" step needed here.
  //
  // ?outlook=connected|error is the OAuth hand-off reporting back. It is
  // taken in during render, against the value last seen, and the URL is
  // then cleaned up and the banner timed out in effects.
  const [seenOutlookParam, setSeenOutlookParam] = useState<string | null>(null);
  if (outlookParam !== seenOutlookParam) {
    setSeenOutlookParam(outlookParam);
    if (outlookParam === "connected") {
      setOutlookConnected(true);
      setOutlookBanner("connected");
    } else if (outlookParam === "error") {
      setOutlookBanner("error");
    }
  }

  useEffect(() => {
    if (outlookParam === "connected" || outlookParam === "error") router.replace("/calendar");
  }, [outlookParam, router]);

  useEffect(() => {
    if (!outlookBanner) return;
    const t = setTimeout(() => setOutlookBanner(null), 4000);
    return () => clearTimeout(t);
  }, [outlookBanner]);

  const fetchOutlookEvents = useCallback(async (year: number, month: number) => {
    try {
      const timeMin = new Date(year, month, 1).toISOString();
      const timeMax = new Date(year, month + 1, 0, 23, 59, 59).toISOString();
      const res = await fetch(`/api/outlook-calendar/events?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}`);
      if (res.status === 401) {
        setOutlookConnected(false);
        setOutlookEvents([]);
        return;
      }
      const data = await res.json();
      const events: OutlookEvent[] = data.events ?? [];
      setOutlookEvents(events);
      try { localStorage.setItem(`sc:outlook:${year}-${month}`, JSON.stringify(events)); } catch {}
    } catch {
      // silently fail — internal meetings still show
    }
  }, []);

  // Stale-while-revalidate: paint instantly from whatever this month showed
  // last time (localStorage), then refresh from Microsoft in the background —
  // the alternative is a blank grid every visit while the token-refresh +
  // Graph round trip completes.
  // The cached copy is swapped in during render when the month changes; only
  // the network refresh needs an effect.
  const cursorYear = cursor.getFullYear();
  const cursorMonth = cursor.getMonth();
  const monthKey = `${cursorYear}-${cursorMonth}`;
  const [eventsMonth, setEventsMonth] = useState<string | null>(null);
  if (eventsMonth !== monthKey) {
    setEventsMonth(monthKey);
    let cached: OutlookEvent[] = [];
    try { cached = JSON.parse(localStorage.getItem(`sc:outlook:${monthKey}`) ?? "[]"); } catch {}
    setOutlookEvents(cached);
  }

  useEffect(() => {
    // fetchOutlookEvents sets state only after its fetch resolves; the rule
    // can't see past the useCallback to tell.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (outlookConnected) fetchOutlookEvents(cursorYear, cursorMonth);
  }, [outlookConnected, cursorYear, cursorMonth, fetchOutlookEvents]);

  // Outlook can't tell us when a meeting changes, so it's asked every minute.
  usePolling(() => { if (outlookConnected) fetchOutlookEvents(cursorYear, cursorMonth); }, 60_000, outlookConnected);

  const meetingsByDate = useMemo(() => {
    const map = new Map<string, KanbanCard[]>();
    for (const c of cards) {
      if (c.type !== "meeting" || !c.meetingDate) continue;
      if (!map.has(c.meetingDate)) map.set(c.meetingDate, []);
      map.get(c.meetingDate)!.push(c);
    }
    for (const list of map.values()) {
      list.sort((a, b) => (a.meetingTime || "").localeCompare(b.meetingTime || ""));
    }
    return map;
  }, [cards]);

  const outlookByDate = useMemo(() => {
    const map = new Map<string, OutlookEvent[]>();
    for (const e of outlookEvents) {
      const key = outlookLocalDay(e.start);
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(e);
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.start.localeCompare(b.start));
    }
    return map;
  }, [outlookEvents]);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();
  const monthLabel = cursor.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  const firstOfMonth = new Date(year, month, 1);
  const gridStart = new Date(year, month, 1 - firstOfMonth.getDay());
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    return d;
  });

  const todayKey = ymd(new Date());
  const selectedMeetings = meetingsByDate.get(selectedDate) ?? [];
  const selectedOutlook = outlookByDate.get(selectedDate) ?? [];
  const selectedDateLabel = new Date(selectedDate + "T00:00:00").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

  function goPrevMonth() { setCursor(new Date(year, month - 1, 1)); }
  function goNextMonth() { setCursor(new Date(year, month + 1, 1)); }
  function goToday() {
    const d = new Date();
    setSelectedDate(ymd(d));
    d.setDate(1);
    setCursor(d);
  }

  // Below lg the month grid and the day panel stack, so the page scrolls
  // normally instead of being pinned to the viewport height.
  return (
    <div className="flex flex-col lg:h-[calc(100dvh-7.5rem)] lg:overflow-hidden">
      <div className="shrink-0">
        <Header
          title="Calendar"
          subtitle="Your meetings and your team's, alongside Outlook."
          className="mb-0"
          actions={
            <Link
              href="/settings#calendars"
              data-tip={outlookConnected ? "Outlook is synced. Manage it in Settings" : "Connect a calendar in Settings"}
              className="inline-flex items-center gap-2 h-8 px-3 rounded-lg border border-line bg-surface text-[13px] font-medium text-fg hover:bg-surface-2 transition-colors"
            >
              {MS_LOGO}
              Outlook
              {outlookConnected ? (
                <span className="w-1.5 h-1.5 rounded-full bg-ink-green" aria-label="Synced" />
              ) : (
                <span className="text-brand-strong">Connect</span>
              )}
            </Link>
          }
        />
      </div>

      {outlookBanner === "connected" && (
        <div className="shrink-0 mt-4 flex items-center gap-2 bg-tint-green border border-ink-green/30 text-ink-green text-xs font-medium px-4 py-2.5 rounded-xl">
          <svg width="14" height="14" viewBox="0 0 18 18" fill="none"><rect x="1" y="1" width="7.5" height="7.5" fill="#F25022"/><rect x="9.5" y="1" width="7.5" height="7.5" fill="#7FBA00"/><rect x="1" y="9.5" width="7.5" height="7.5" fill="#00A4EF"/><rect x="9.5" y="9.5" width="7.5" height="7.5" fill="#FFB900"/></svg>
          Outlook Calendar connected. Your events are now synced.
        </div>
      )}
      {outlookBanner === "error" && (
        <div className="shrink-0 mt-4 flex items-center gap-2 bg-tint-rose border border-ink-rose/30 text-ink-rose text-xs font-medium px-4 py-2.5 rounded-xl">
          Outlook Calendar connection failed. Please try again.
        </div>
      )}

      <div className="flex-1 min-h-0 grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:grid-rows-[minmax(0,1fr)] gap-5 mt-4">
      <div className="h-115 lg:h-auto min-h-0 min-w-0 flex flex-col card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-line shrink-0">
          <p className="section-title">{monthLabel}</p>
          <div className="flex items-center gap-2">
            <button
              onClick={goToday}
              className="btn btn-secondary btn-sm"
            >
              Today
            </button>
            <button
              onClick={goPrevMonth}
              className="btn btn-secondary btn-sm btn-icon"
            >
              <ChevronLeft />
            </button>
            <button
              onClick={goNextMonth}
              className="btn btn-secondary btn-sm btn-icon"
            >
              <ChevronRight />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 border-b border-line shrink-0">
          {WEEKDAYS.map((d) => (
            <div key={d} className="py-2 text-center text-xs font-medium text-fg-subtle">
              {d}
            </div>
          ))}
        </div>

        <div className="flex-1 min-h-0 grid grid-cols-7 grid-rows-6">
          {cells.map((d, i) => {
            const key = ymd(d);
            const inMonth = d.getMonth() === month;
            const isToday = key === todayKey;
            const isSelected = key === selectedDate;
            const dayMeetings = meetingsByDate.get(key) ?? [];
            const dayOutlook = outlookByDate.get(key) ?? [];
            const allItems = [
              ...dayMeetings.map((m) => ({ kind: "meeting" as const, card: m })),
              ...dayOutlook.map((e) => ({ kind: "outlook" as const, event: e })),
            ];
            const visible = allItems.slice(0, 2);
            const overflow = allItems.length - visible.length;
            return (
              <div
                key={i}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedDate(key)}
                onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") setSelectedDate(key); }}
                className={`relative min-h-0 overflow-hidden flex flex-col cursor-pointer border-b border-r border-line-soft px-1.5 py-1 transition-colors ${(i + 1) % 7 === 0 ? "border-r-0" : ""} ${i >= 35 ? "border-b-0" : ""} ${!inMonth ? "bg-surface-2" : isSelected ? "bg-brand-tint" : "hover:bg-surface-2"}`}
              >
                <span
                  className={`inline-flex items-center justify-center w-5 h-5 rounded-full text-[11px] font-medium leading-none shrink-0 ${
                    isToday ? "bg-brand text-white" : isSelected ? "ring-2 ring-brand text-brand" : inMonth ? "text-fg" : "text-fg-faint"
                  }`}
                >
                  {d.getDate()}
                </span>
                {(() => {
                  const dt = (calTags[`day:${key}`] ?? []).map((k) => byKey[k]).filter(Boolean);
                  if (!dt.length) return null;
                  return (
                    <span className="absolute top-1 right-1 hidden sm:flex items-center gap-0.5 max-w-[70%]" data-tip={dt.map((t) => t!.label).join(", ")}>
                      <span className={`truncate text-[10px] font-semibold px-1.5 py-[1px] rounded-full ${dt[0]!.className}`}>{dt[0]!.label}</span>
                      {dt.length > 1 && <span className="text-[10px] text-fg-subtle">+{dt.length - 1}</span>}
                    </span>
                  );
                })()}
                {(calTags[`day:${key}`] ?? []).some((k) => byKey[k]) && (
                  <span className={`sm:hidden absolute top-1 right-1 w-1.5 h-1.5 rounded-full ${byKey[(calTags[`day:${key}`] ?? []).find((k) => byKey[k])!]!.dot}`} />
                )}
                {/* On a phone a day is ~50px wide: labels would be two letters,
                    so it shows a dot per event instead, and tapping the day
                    lists them in the panel below. */}
                {allItems.length > 0 && (
                  <div className="sm:hidden flex items-center gap-0.5 mt-1 px-0.5">
                    {allItems.slice(0, 3).map((item) => (
                      <span
                        key={item.kind === "meeting" ? item.card.id : item.event.id}
                        className={`w-1.5 h-1.5 rounded-full ${item.kind === "meeting" ? "bg-ink-blue" : "bg-ink-indigo"}`}
                      />
                    ))}
                    {allItems.length > 3 && <span className="text-[11px] text-fg-subtle leading-none ml-0.5">+{allItems.length - 3}</span>}
                  </div>
                )}
                <div className="hidden sm:block mt-0.5 space-y-0.5 min-h-0 overflow-hidden">
                  {visible.map((item) =>
                    item.kind === "meeting" ? (
                      <button
                        key={item.card.id}
                        onClick={(e) => { e.stopPropagation(); setSelectedCard(item.card); setDetailOpen(true); }}
                        data-tip={item.card.title}
                        className={`w-full flex items-center px-1.5 py-[3px] rounded-md hover:brightness-95 transition text-left ${tone(item.card.tags, "bg-tint-blue text-ink-blue")}`}
                      >
                        <span className="text-[11px] font-medium leading-[1.3] line-clamp-2 break-words">{item.card.title}</span>
                      </button>
                    ) : (
                      <button
                        key={item.event.id}
                        onClick={(e) => { e.stopPropagation(); setSelectedOutlookEvent(item.event); setOutlookDetailOpen(true); }}
                        data-tip={item.event.title}
                        className={`w-full flex items-center px-1.5 py-[3px] rounded-md hover:brightness-95 transition text-left ${tone(calTags[`outlook:${item.event.id}`], "bg-tint-indigo text-ink-indigo")}`}
                      >
                        <span className="text-[11px] font-medium leading-[1.3] line-clamp-2 break-words">{item.event.title}</span>
                      </button>
                    )
                  )}
                  {overflow > 0 && (
                    <p className="text-[11px] text-fg-subtle px-1 leading-[1.3]">+{overflow} more</p>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="min-h-0 flex flex-col max-h-96 lg:max-h-none card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-line shrink-0">
          <div className="flex items-center justify-between gap-2">
            <p className="section-title">{selectedDateLabel}</p>
            <button
              onClick={() => setTagging(tagging === `day:${selectedDate}` ? null : `day:${selectedDate}`)}
              data-tip="Tag this day for the whole team"
              aria-pressed={tagging === `day:${selectedDate}`}
              className="btn btn-ghost btn-sm shrink-0"
            >
              <Tag /> Tag day
            </button>
          </div>
          {(calTags[`day:${selectedDate}`] ?? []).length > 0 && tagging !== `day:${selectedDate}` && (
            <div className="mt-2"><TagChips tags={calTags[`day:${selectedDate}`]} max={6} /></div>
          )}
          {tagging === `day:${selectedDate}` && (
            <div className="mt-3 rounded-xl border border-line p-3 space-y-2.5">
              {calTagsSetup && <p className="text-xs rounded-lg px-3 py-2 bg-tint-amber text-ink-amber">{calTagsSetup}</p>}
              <TagPicker value={calTags[`day:${selectedDate}`] ?? []} onChange={(t) => void saveCalTags(`day:${selectedDate}`, t)} />
              <div className="flex items-center justify-between">
                <ManageTagsButton />
                <button onClick={() => setTagging(null)} className="btn btn-secondary btn-sm">Done</button>
              </div>
            </div>
          )}
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {selectedMeetings.length === 0 && selectedOutlook.length === 0 ? (
            <div className="min-h-24 h-full flex items-center justify-center text-sm text-fg-muted text-center px-4 py-10">
              No meetings scheduled this day
            </div>
          ) : (
            <>
              {selectedMeetings.map((m) => {
                const company = m.company?.trim() || NO_COMPANY_LABEL;
                const openDetail = () => { setSelectedCard(m); setDetailOpen(true); };
                return (
                  <div
                    key={m.id}
                    role="button"
                    tabIndex={0}
                    onClick={openDetail}
                    onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") openDetail(); }}
                    className="w-full card px-3 py-2.5 hover:border-line-strong hover:shadow-sm transition-[border-color,box-shadow] text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-sm font-semibold text-fg truncate">{m.title}</p>
                      </div>
                      <button
                        onClick={(e) => { e.stopPropagation(); openDetail(); }}
                        className="btn btn-ghost btn-sm btn-icon shrink-0 w-7 h-7"
                        aria-label="Edit"
                      >
                        <Pencil />
                      </button>
                    </div>
                    {m.meetingTime && (
                      <p className="text-xs text-fg-subtle mt-1.5">{formatMeetingTimeRange(m.meetingTime, m.duration)}</p>
                    )}
                    {m.tags?.length > 0 && <div className="mt-1.5"><TagChips tags={m.tags} max={4} /></div>}
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <Building2 className="w-3 h-3 text-fg-faint shrink-0" />
                      <p className="flex-1 min-w-0 text-xs text-fg-muted truncate">{company}</p>
                    </div>
                    {m.assignees && m.assignees.length > 0 && (
                      <div className="flex items-start gap-1.5 mt-1.5">
                        <Users className="w-3 h-3 text-fg-faint shrink-0 mt-0.5" />
                        <p className="text-xs text-fg-muted leading-snug">{m.assignees.join(", ")}</p>
                      </div>
                    )}
                  </div>
                );
              })}
              {selectedOutlook.map((e) => {
                const company = resolveEventCompany(e);
                const people = e.attendees ?? [];
                const openDetail = () => { setSelectedOutlookEvent(e); setOutlookDetailOpen(true); };
                return (
                  <div
                    key={e.id}
                    role="button"
                    tabIndex={0}
                    onClick={openDetail}
                    onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") openDetail(); }}
                    className="w-full card px-3 py-2.5 hover:border-line-strong hover:shadow-sm transition-[border-color,box-shadow] text-left cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <p className="text-sm font-semibold text-fg truncate">{e.title}</p>
                      </div>
                      <button
                        onClick={(ev) => { ev.stopPropagation(); setTagging(tagging === `outlook:${e.id}` ? null : `outlook:${e.id}`); }}
                        className="btn btn-ghost btn-sm btn-icon shrink-0 w-7 h-7"
                        data-tip="Tag this meeting (only you see it)"
                        aria-label="Tag meeting"
                      >
                        <Tag />
                      </button>
                    </div>
                    <p className="text-xs text-fg-subtle mt-1.5">{outlookTimeRange(e.start, e.end, e.isAllDay)}</p>
                    {(calTags[`outlook:${e.id}`] ?? []).length > 0 && tagging !== `outlook:${e.id}` && (
                      <div className="mt-1.5"><TagChips tags={calTags[`outlook:${e.id}`]} max={4} /></div>
                    )}
                    {tagging === `outlook:${e.id}` && (
                      <div className="mt-2.5 pt-2.5 border-t border-line-soft space-y-2" onClick={(ev) => ev.stopPropagation()}>
                        <TagPicker value={calTags[`outlook:${e.id}`] ?? []} onChange={(t) => void saveCalTags(`outlook:${e.id}`, t)} />
                        <div className="flex justify-end"><button onClick={() => setTagging(null)} className="btn btn-secondary btn-sm">Done</button></div>
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <Building2 className="w-3 h-3 text-fg-faint shrink-0" />
                      <p className="flex-1 min-w-0 text-xs text-fg-muted truncate">{company}</p>
                    </div>
                    {people.length > 0 && (
                      <div className="flex items-start gap-1.5 mt-1.5">
                        <Users className="w-3 h-3 text-fg-faint shrink-0 mt-0.5" />
                        <p className="text-xs text-fg-muted leading-snug">{people.map((p) => p.name || p.email).join(", ")}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
      </div>

      <TaskDetailDrawer
        card={selectedCard}
        open={detailOpen}
        onClose={() => { setDetailOpen(false); setSelectedCard(null); }}
        onUpdate={async (id, patch) => { await updateTask(id, patch); }}
        onDelete={async (id) => { await removeTask(id); }}
      />
      <OutlookEventDetailDrawer
        event={selectedOutlookEvent}
        open={outlookDetailOpen}
        onClose={() => { setOutlookDetailOpen(false); setSelectedOutlookEvent(null); }}
      />
    </div>
  );
}
