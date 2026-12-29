"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  MessageSquare, StickyNote, CalendarDays, ArrowRight, Phone, PhoneMissed, Voicemail as VoicemailIcon,
  Plus, PenSquare, Check, Inbox, AlertTriangle, Sparkles, Activity,
  ChevronLeft, ChevronRight, PhoneCall, PhoneIncoming, PhoneOutgoing, ClipboardList,
} from "lucide-react";
import TodaySchedule from "@/components/dashboard/TodaySchedule";
import PersonAvatar from "@/components/ui/PersonAvatar";
import AddTaskDrawer, { type KanbanCard } from "@/components/tasks/AddTaskDrawer";
import CallLink from "@/components/phone/CallLink";
import LiveCalls from "@/components/calls/LiveCalls";
import { usePhone } from "@/components/phone/PhoneProvider";
import { TagChips } from "@/components/ui/TagPicker";
import { colourFor, initialsFor } from "@/components/messages/Avatar";
import { useAuth } from "@/lib/auth-context";
import { canSeeWidget } from "@/lib/dashboard-widgets";
import { hasPageAccess } from "@/lib/nav-pages";
import { hasPageOption } from "@/lib/page-options";
import { addTask, subscribeTasks, updateTask } from "@/lib/db/tasks";
import { useCurrentEmployeeId } from "@/lib/hooks/use-current-employee-id";
import { subscribeNotes, type Note } from "@/lib/db/notes";
import { useUnreadMessages } from "@/lib/unread-messages";
import { meetingWhen, useUpcomingMeetings } from "@/lib/use-upcoming-meetings";
import { useToast } from "@/lib/toast";
import { formatPhone } from "@/lib/utils";
import type { SmsConversation } from "@/lib/ringlogix-messages";

/**
 * The dashboard: one thing to do next, how the day is going, and everything
 * waiting on you in a single list.
 *
 *  ┌ Focus (ink card): greeting + the one next thing ┐ ┌ Pulse: replies, 7 days ┐
 *  ├ Your queue: texts, calls, voicemail, tasks      ┤ ├ Today (schedule)       ┤
 *  │ (one list, filter pills)                        │ ├ Notes                  ┤
 *
 * Everything is actionable where it sits (open the thread, call back, tick
 * the task off) rather than a count that sends you somewhere else.
 */

function greeting(hour: number) {
  return hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
}

function ago(ms: number, now: number) {
  const m = Math.round((now - ms) / 60_000);
  if (m < 1) return "now";
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
}

/** "12 minutes ago", "3 hours ago": spelled out for the top card. */
function agoLong(ms: number, now: number) {
  const m = Math.max(0, Math.round((now - ms) / 60_000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? "" : "s"} ago`;
}

/** "Today at 2:14 PM", "Yesterday at 9:02 AM", "Mon, Dec 14 at 4:30 PM". */
function whenLong(ms: number, now: number) {
  const t = new Date(ms).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  if (ms >= start.getTime()) return `Today at ${t}`;
  if (ms >= start.getTime() - 86_400_000) return `Yesterday at ${t}`;
  return `${new Date(ms).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" })} at ${t}`;
}

/** A due date ("2026-12-14") as "due yesterday", "was due Dec 12". */
function dueLong(date: string, today: string) {
  const days = Math.round((new Date(`${today}T12:00`).getTime() - new Date(`${date}T12:00`).getTime()) / 86_400_000);
  if (days === 0) return "Due today";
  if (days === 1) return "Was due yesterday";
  if (days > 1) return `Was due ${new Date(`${date}T12:00`).toLocaleDateString([], { month: "short", day: "numeric" })} · ${days} days late`;
  return `Due ${new Date(`${date}T12:00`).toLocaleDateString([], { month: "short", day: "numeric" })}`;
}

/** 0:42, 12:05, 1:02:09 */
function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

/** A call the signed-in person is on right now (/api/phone/live). */
interface MyLiveCall {
  id: string;
  state: "ringing" | "talking" | "held" | "parked";
  outgoing: boolean;
  name: string;
  number: string;
  startedAt: number;
  answeredAt: number | null;
}

/** A call you're on right now. */
const isLive = (kind: string) => kind === "live";

/** One card in the top slideshow. */
interface Slide {
  key: string;
  kind: "live" | "call" | "text" | "task" | "meeting";
  eyebrow: string;
  title: string;
  sub: string;
  time: string;
  Icon: typeof Inbox;
  action: ReactNode;
}

const dayKey = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

/** The note colours from the Notes board, as card tints. */
const NOTE_TINT: Record<string, string> = {
  amber: "bg-tint-amber", green: "bg-tint-green", blue: "bg-tint-blue",
  violet: "bg-tint-violet", pink: "bg-tint-pink", teal: "bg-tint-teal",
};

function Panel({
  title, href, icon, tone, count, children, action, className = "", bodyClass = "",
}: {
  title: string;
  href?: string;
  icon: React.ReactNode;
  tone: string;
  count?: number;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClass?: string;
}) {
  return (
    <section className={`card rounded-[18px] overflow-hidden flex flex-col ${className}`}>
      <header className="flex items-center justify-between gap-2 pl-5 pr-3 h-14 border-b border-line-soft shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 [&>svg]:w-3.5 [&>svg]:h-3.5 ${tone}`}>{icon}</span>
          <h2 className="font-display text-[15px] font-bold tracking-[-0.02em] text-fg truncate">{title}</h2>
          {count !== undefined && count > 0 && <span className="badge badge-brand tabular-nums font-semibold">{count}</span>}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {action}
          {href && (
            <Link href={href} className="btn btn-plain btn-sm">
              View all <ArrowRight />
            </Link>
          )}
        </div>
      </header>
      <div className={`flex-1 ${bodyClass}`}>{children}</div>
    </section>
  );
}

function Empty({ icon: Icon, text }: { icon: typeof Inbox; text: string }) {
  return (
    <div className="px-5 py-10 text-center">
      <span className="w-11 h-11 rounded-full bg-surface-3 flex items-center justify-center mx-auto mb-3">
        <Icon className="w-5 h-5 text-fg-subtle" />
      </span>
      <p className="text-sm font-medium text-fg-muted">{text}</p>
    </div>
  );
}

type Day = { label: string; full: string; texts: number; calls: number; today: boolean };

/** Last 7 days as stacked columns: texts (orange) under calls (blue). */
function WeekBars({ days }: { days: Day[] }) {
  const max = Math.max(1, ...days.map((d) => d.texts + d.calls));
  const pct = (n: number) => `${(n / max) * 100}%`;
  return (
    <div>
      <div className="flex items-end gap-2 h-24 border-b border-line">
        {days.map((d) => {
          const total = d.texts + d.calls;
          return (
            // Hover target is the whole column; the app's tooltip keeps the
            // label on screen next to the card's edge.
            <div
              key={d.full}
              className="group relative flex-1 h-full flex flex-col justify-end items-center"
              data-tip={`${d.full}: ${d.texts} text${d.texts === 1 ? "" : "s"} · ${d.calls} call${d.calls === 1 ? "" : "s"}`}
            >
              {d.today && total > 0 && <span className="text-[11px] font-bold text-fg tabular-nums mb-1">{total}</span>}
              {total ? (
                <span
                  className={`w-full max-w-[22px] flex flex-col gap-[2px] transition-[height] duration-700 ${d.today ? "" : "opacity-45 group-hover:opacity-70"}`}
                  style={{ height: `max(6px, ${pct(total)})` }}
                >
                  {d.calls > 0 && <span className="w-full bg-ink-blue rounded-t-[4px]" style={{ flexGrow: d.calls }} />}
                  {d.texts > 0 && <span className={`w-full bg-brand ${d.calls ? "" : "rounded-t-[4px]"}`} style={{ flexGrow: d.texts }} />}
                </span>
              ) : (
                <span className="w-full max-w-[22px] h-[2px] bg-line" />
              )}
            </div>
          );
        })}
      </div>
      <div className="flex gap-2 mt-1.5">
        {days.map((d) => (
          <span key={d.full} className={`flex-1 text-center text-[11px] ${d.today ? "font-bold text-fg" : "text-fg-subtle"}`}>{d.label}</span>
        ))}
      </div>
    </div>
  );
}

type QueueKind = "text" | "call" | "voicemail" | "task";
type QueueItem = {
  id: string;
  kind: QueueKind;
  /** Lower sorts first. */
  rank: number;
  at: number;
  node: React.ReactNode;
};

const FILTERS: Array<{ key: "all" | QueueKind; label: string }> = [
  { key: "all", label: "All" },
  { key: "text", label: "Texts" },
  { key: "call", label: "Calls" },
  { key: "voicemail", label: "Voicemail" },
  { key: "task", label: "Tasks" },
];

export default function DashboardPage() {
  const { authUser } = useAuth();
  const toast = useToast();
  const phone = usePhone();
  const widgets = authUser?.dashboardWidgets;
  const access = authUser?.access;
  const show = (key: string) => canSeeWidget(key, widgets);
  const canMessages = hasPageAccess("/messages", access);
  const canTasks = hasPageAccess("/tasks", access);
  const canNotes = hasPageAccess("/notes", access);

  // Taken once: the greeting and "2h ago" don't need to tick.
  const [now, setNow] = useState(() => Date.now());
  const [cards, setCards] = useState<KanbanCard[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  // Starts from the copy Messages keeps in this tab (sc:inbox-v1), so the
  // list paints at once; the fetch below brings it up to date.
  const [threads, setThreads] = useState<{ list: SmsConversation[]; names: Record<string, string>; contacts: Record<string, { name: string }> } | null>(() => {
    try {
      const raw = typeof window === "undefined" ? null : sessionStorage.getItem("sc:inbox-v1");
      const c = raw ? JSON.parse(raw) : null;
      return c && Array.isArray(c.conversations) ? { list: c.conversations, names: c.names ?? {}, contacts: c.contacts ?? {} } : null;
    } catch {
      return null;
    }
  });
  const [adding, setAdding] = useState(false);
  const [completing, setCompleting] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | QueueKind>("all");
  const [expanded, setExpanded] = useState(false);

  useEffect(() => subscribeTasks(setCards), []);
  useEffect(() => subscribeNotes(setNotes), []);
  // Only their own notes and ones shared with them, never a colleague's.
  const myEmployeeId = useCurrentEmployeeId();
  const myNotes = useMemo(() => notes.filter((n) => n.authorId === myEmployeeId || n.recipientIds.includes(myEmployeeId)), [notes, myEmployeeId]);
  // Kept live: texts and your calls are re-read every 30 seconds (and when
  // the tab comes back), so Pulse and the queue move as the day does.
  const loadRecents = phone?.loadRecents;
  useEffect(() => {
    let live = true;
    const loadThreads = () => {
      if (!canMessages) return;
      fetch("/api/ringlogix/messages", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => {
          if (!live || !b) return;
          setThreads({ list: b.conversations ?? [], names: b.names ?? {}, contacts: b.contacts ?? {} });
          try {
            sessionStorage.setItem("sc:inbox-v1", JSON.stringify({ conversations: b.conversations ?? [], names: b.names ?? {}, contacts: b.contacts ?? {}, senders: b.senders ?? [] }));
          } catch { /* only costs the instant paint next time */ }
        })
        .catch(() => {});
    };
    const tick = () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      loadThreads();
      loadRecents?.();
    };
    loadThreads();
    loadRecents?.();
    const timer = setInterval(tick, 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => { live = false; clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [canMessages, loadRecents]);

  // The calls you're on right now, on any of your phones. Polled every few
  // seconds while the tab is visible; a 1s clock runs only during a call.
  const [liveCalls, setLiveCalls] = useState<MyLiveCall[]>([]);
  // Asked even when the portal phone isn't connected: a call on the desk
  // phone or the mobile app is still yours. No extension = an empty list.
  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/phone/live", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => { if (alive && b) setLiveCalls(Array.isArray(b.calls) ? b.calls : []); })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 5_000);
    document.addEventListener("visibilitychange", load);
    return () => { alive = false; clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, []);
  const [clockNow, setClockNow] = useState(() => Date.now());
  const portalCall = phone?.call && phone.call.state !== "ended" ? phone.call : null;
  const onCall = liveCalls.length > 0 || Boolean(portalCall);
  useEffect(() => {
    if (!onCall) return;
    const t = setInterval(() => setClockNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [onCall]);

  const unread = useUnreadMessages();
  const me = (authUser?.displayName ?? "").trim().toLowerCase();
  const today = new Date(now).toISOString().slice(0, 10);

  const mine = useMemo(
    () =>
      cards
        .filter((c) => c.column !== "done" && c.assignees.some((a) => a.trim().toLowerCase() === me))
        .sort((a, b) => (a.dueDate || "9999").localeCompare(b.dueDate || "9999")),
    [cards, me],
  );
  const isLate = (c: KanbanCard) => !c.dueDateTbd && Boolean(c.dueDate) && c.dueDate < today;
  const overdue = mine.filter(isLate);
  const dueToday = mine.filter((c) => c.dueDate === today);

  const waiting = useMemo(() => (threads?.list ?? []).filter((t) => t.unread).sort((a, b) => b.lastAt - a.lastAt), [threads]);
  const person = (t: SmsConversation) => {
    if (t.name) return t.name;
    if (t.remoteExtension) return threads?.names[t.remoteExtension] ?? `Extension ${t.remoteExtension}`;
    const d = (t.remoteNumbers[0] ?? t.remote).slice(-10);
    return threads?.contacts[d]?.name || formatPhone(t.remoteNumbers[0] ?? t.remote) || "Unknown";
  };

  // Calls and voicemail for your own extension, from the portal phone.
  const recents = phone?.recents ?? null;
  const missed = useMemo(() => {
    if (!recents) return [];
    const startOfDay = new Date(now); startOfDay.setHours(0, 0, 0, 0);
    return recents.calls.filter((c) =>
      !c.answered && c.at >= startOfDay.getTime() &&
      (c.direction === "in" || (c.direction === "internal" && c.toExtension === recents.extension && c.fromExtension !== recents.extension)),
    );
  }, [recents, now]);
  const voicemails = useMemo(() => recents?.voicemails ?? [], [recents]);

  // ── Pulse: today's calls (your extension) and texts, and the last 7 days
  // of both, each conversation counted on the day of its latest message.
  const pulse = useMemo(() => {
    const list = threads?.list ?? [];
    const calls = recents?.calls ?? [];
    const texts = new Map<string, number>();
    for (const t of list) texts.set(dayKey(t.lastAt), (texts.get(dayKey(t.lastAt)) ?? 0) + 1);
    const rang = new Map<string, number>();
    for (const c of calls) rang.set(dayKey(c.at), (rang.get(dayKey(c.at)) ?? 0) + 1);
    const days: Day[] = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - (6 - i));
      const k = dayKey(d.getTime());
      return {
        label: i === 6 ? "Today" : d.toLocaleDateString([], { weekday: "narrow" }),
        full: d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" }),
        texts: texts.get(k) ?? 0,
        calls: rang.get(k) ?? 0,
        today: i === 6,
      };
    });
    const todays = list.filter((t) => dayKey(t.lastAt) === dayKey(now));
    const answered = todays.filter((t) => !t.theirTurn).length;
    const callsToday = calls.filter((c) => dayKey(c.at) === dayKey(now));
    return {
      days,
      todays: todays.length,
      answered,
      callsToday: callsToday.length,
      picked: callsToday.filter((c) => c.answered && c.direction !== "out").length,
      made: callsToday.filter((c) => c.direction === "out").length,
      week: days.reduce((s, d) => s + d.texts + d.calls, 0),
    };
  }, [threads, recents, now]);

  async function complete(card: KanbanCard) {
    setCompleting(card.id);
    try {
      await updateTask(card.id, { column: "done", columnSetAt: new Date().toISOString() });
      toast.success(`Done: ${card.title}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't update the task");
    } finally {
      setCompleting(null);
    }
  }

  const first = authUser?.displayName?.split(" ")[0] ?? "";
  const outlook = useUpcomingMeetings();
  const nextMeeting = useMemo(() => {
    const t = new Date(now);
    const hhmm = `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`;
    return cards
      .filter((c) => c.type === "meeting" && c.meetingDate === today && (c.meetingTime ?? "") >= hhmm)
      .sort((a, b) => (a.meetingTime ?? "").localeCompare(b.meetingTime ?? ""))[0];
  }, [cards, today, now]);

  // ── The top card's slideshow: a call you're on (always first, and the card
  // stays on it), then calls you missed today, texts waiting, overdue and
  // today's tasks, and your next meeting.
  const nameFor = (number: string) => {
    if (!number) return "";
    if (/^\d{2,5}$/.test(number)) return threads?.names[number] ?? `Extension ${number}`;
    return threads?.contacts[number.replace(/\D/g, "").slice(-10)]?.name || "";
  };
  const slides: Slide[] = [];
  const live = liveCalls.map((c) => ({ ...c, who: c.name || nameFor(c.number) || formatPhone(c.number) || c.number || "Unknown caller" }));
  if (!live.length && portalCall) {
    const n = portalCall.number;
    live.push({ id: "portal", state: portalCall.held ? "held" : portalCall.state === "active" ? "talking" : "ringing", outgoing: portalCall.direction === "out", name: portalCall.name, number: n, startedAt: portalCall.startedAt ?? clockNow, answeredAt: portalCall.state === "active" ? portalCall.startedAt : null, who: portalCall.name || nameFor(n) || formatPhone(n) || n || "Unknown caller" });
  }
  for (const c of live) {
    const ringing = c.state === "ringing";
    const number = c.number && c.who !== formatPhone(c.number) && c.who !== c.number ? ` · ${formatPhone(c.number) || c.number}` : "";
    slides.push({
      key: `live-${c.id}`, kind: "live",
      eyebrow: ringing ? (c.outgoing ? "Calling" : "Incoming call") : c.state === "held" ? "On hold" : c.state === "parked" ? "Parked" : "On a call",
      title: ringing && !c.outgoing ? `${c.who} is calling` : c.outgoing && ringing ? `Ringing ${c.who}` : `With ${c.who}`,
      sub: `${c.outgoing ? "You called" : "They called"}${number}`,
      time: ringing ? `Ringing for ${clock(clockNow - c.startedAt)}` : `${clock(clockNow - (c.answeredAt ?? c.startedAt))} on the line`,
      Icon: ringing ? (c.outgoing ? PhoneOutgoing : PhoneIncoming) : PhoneCall,
      action: phone ? <button type="button" onClick={() => phone.setOpen(true)} className="btn btn-primary">Open phone <ArrowRight /></button> : null,
    });
  }
  for (const call of missed) {
    const number = call.direction === "in" ? call.fromNumber : call.fromExtension;
    const who = call.fromName || nameFor(number) || formatPhone(number) || number || "Unknown caller";
    slides.push({
      key: `call-${call.id}`, kind: "call", eyebrow: call.voicemail ? "Missed call · voicemail" : "Missed call",
      title: `Call back ${who}`, sub: call.voicemail ? "They left you a voicemail" : formatPhone(number) && who !== formatPhone(number) ? formatPhone(number) : "No voicemail left",
      time: `${whenLong(call.at, now)} · ${agoLong(call.at, now)}`, Icon: PhoneMissed,
      action: number ? <CallLink number={number} name={call.fromName} className="btn btn-primary">Call back <ArrowRight /></CallLink> : null,
    });
  }
  if (canMessages) {
    for (const text of waiting.slice(0, 6)) {
      slides.push({
        key: `text-${text.sessionId}`, kind: "text", eyebrow: "Waiting on a reply",
        title: person(text), sub: text.lastMessage || (text.hasMedia ? "Sent a picture" : "New message"),
        time: `${whenLong(text.lastAt, now)} · ${agoLong(text.lastAt, now)}`, Icon: MessageSquare,
        action: <Link href={`/messages?session=${encodeURIComponent(text.sessionId)}`} className="btn btn-primary">Reply <ArrowRight /></Link>,
      });
    }
  }
  for (const task of [...overdue, ...dueToday].slice(0, 6)) {
    const late = isLate(task);
    slides.push({
      key: `task-${task.id}`, kind: "task", eyebrow: late ? "Overdue task" : "Due today",
      title: task.title, sub: task.description?.trim() || (late ? "This one is past its due date" : "On your list for today"),
      time: dueLong(task.dueDate, today), Icon: late ? AlertTriangle : ClipboardList,
      action: <button type="button" onClick={() => complete(task)} disabled={completing === task.id} className="btn btn-primary"><Check /> Mark done</button>,
    });
  }
  // The next Outlook meeting, unless a portal meeting comes first.
  const nextOutlook = outlook.meetings.find((m) => m.start.getTime() > now - 5 * 60 * 1000);
  const portalFirst = nextMeeting && nextOutlook ? new Date(`${today}T${nextMeeting.meetingTime}`).getTime() <= nextOutlook.start.getTime() : Boolean(nextMeeting);
  if (nextOutlook && !portalFirst) {
    slides.push({
      key: `outlook-${nextOutlook.id}`, kind: "meeting", eyebrow: "Next meeting", title: nextOutlook.title,
      sub: nextOutlook.joinUrl ? "Online meeting" : nextOutlook.location || "On your Outlook calendar",
      time: meetingWhen(nextOutlook, now),
      Icon: CalendarDays,
      action: nextOutlook.joinUrl
        ? <a href={nextOutlook.joinUrl} target="_blank" rel="noreferrer" className="btn btn-primary">Join <ArrowRight /></a>
        : nextOutlook.link ? <a href={nextOutlook.link} target="_blank" rel="noreferrer" className="btn btn-primary">Open <ArrowRight /></a> : null,
    });
  } else if (nextMeeting) {
    slides.push({
      key: `meet-${nextMeeting.id}`, kind: "meeting", eyebrow: "Next meeting", title: nextMeeting.title,
      sub: nextMeeting.meetingUrl ? "Online meeting" : "On your calendar",
      time: `Today at ${new Date(`${today}T${nextMeeting.meetingTime}`).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`,
      Icon: CalendarDays,
      action: nextMeeting.meetingUrl ? <a href={nextMeeting.meetingUrl} target="_blank" rel="noreferrer" className="btn btn-primary">Join <ArrowRight /></a> : null,
    });
  }

  // Which slide shows. A new live call jumps the card to it; otherwise the
  // card moves on by itself every 8 seconds, pausing on hover, focus and
  // during a call.
  const liveKey = live.map((c) => c.id).join(",");
  const [nav, setNav] = useState({ i: 0, live: "" });
  const [paused, setPaused] = useState(false);
  const count = slides.length;
  const index = count === 0 ? 0 : nav.live === liveKey ? nav.i % count : 0;
  const go = (step: number) => setNav({ i: (index + step + count) % count, live: liveKey });
  useEffect(() => {
    if (count < 2 || paused || liveKey) return;
    const t = setInterval(() => setNav((p) => ({ i: ((p.live === liveKey ? p.i : 0) + 1) % count, live: liveKey })), 8_000);
    return () => clearInterval(t);
  }, [count, paused, liveKey]);
  const slide = slides[index];

  const facts = [
    canMessages && show("reply") && { label: "Need a reply", value: unread ?? "–", href: "/messages" },
    phone && show("missed") && { label: "Missed today", value: recents ? missed.length : "–" },
    canTasks && show("opentasks") && { label: "Open tasks", value: mine.length, href: "/tasks" },
    canTasks && show("overdue") && { label: "Overdue", value: overdue.length, href: "/tasks", warn: overdue.length > 0 },
  ].filter(Boolean) as Array<{ label: string; value: number | string; href?: string; warn?: boolean }>;

  // The service's everyday actions, the phone first.
  const actions = [
    phone && { label: "Call", Icon: Phone, onClick: () => phone.setOpen(true) },
    canMessages && { label: "New text", Icon: PenSquare, href: "/messages" },
    canTasks && { label: "New task", Icon: Plus, onClick: () => setAdding(true) },
    canNotes && { label: "New note", Icon: StickyNote, href: "/notes" },
  ].filter(Boolean) as Array<{ label: string; Icon: typeof Inbox; href?: string; onClick?: () => void }>;

  // ── Everything waiting on you, in one list.
  const queue: QueueItem[] = [];
  if (phone) {
    for (const c of missed) {
      const number = c.direction === "in" ? c.fromNumber : c.fromExtension;
      const who = c.fromName || formatPhone(number) || number || "Unknown";
      queue.push({
        id: `call-${c.id}`, kind: "call", rank: 0, at: c.at,
        node: (
          <div className="flex items-center gap-3 px-5 py-3">
            <span className="w-9 h-9 rounded-full bg-tint-rose text-ink-rose flex items-center justify-center shrink-0"><PhoneMissed className="w-4 h-4" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-fg truncate">{who}</span>
              <span className="block text-[12.5px] text-fg-muted truncate">Missed call{c.voicemail ? " · left voicemail" : ""}</span>
            </span>
            <span className="text-[11px] text-fg-subtle shrink-0 tabular-nums">{ago(c.at, now)}</span>
            {number && <CallLink number={number} name={c.fromName} className="btn btn-secondary btn-sm">Call back</CallLink>}
          </div>
        ),
      });
    }
    for (const v of voicemails) {
      const number = v.fromNumber || v.fromExtension;
      const who = v.fromName || formatPhone(number) || number || "Unknown caller";
      queue.push({
        id: `vm-${v.id}`, kind: "voicemail", rank: 2, at: v.at,
        node: (
          <button type="button" onClick={() => phone.setOpen(true)} className="w-full flex items-center gap-3 px-5 py-3 text-left hover:bg-surface-2 transition-colors">
            <span className="w-9 h-9 rounded-full bg-tint-violet text-ink-violet flex items-center justify-center shrink-0"><VoicemailIcon className="w-4 h-4" /></span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-fg truncate">{who}</span>
              <span className="block text-[12.5px] text-fg-muted truncate">{v.transcription || "Voicemail"}</span>
            </span>
            <span className="text-[11px] text-fg-subtle shrink-0 tabular-nums">{ago(v.at, now)}</span>
          </button>
        ),
      });
    }
  }
  if (show("messages") && canMessages) {
    for (const t of waiting) {
      const who = person(t);
      queue.push({
        id: `text-${t.sessionId}`, kind: "text", rank: 1, at: t.lastAt,
        node: (
          <Link href={`/messages?session=${encodeURIComponent(t.sessionId)}`} className="group flex items-center gap-3 px-5 py-3 hover:bg-surface-2 transition-colors">
            <span className={`w-9 h-9 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 ${colourFor(who)}`}>{initialsFor(who)}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className="text-sm font-semibold text-fg truncate">{who}</span>
                <span className="w-1.5 h-1.5 rounded-full bg-brand shrink-0" />
              </span>
              <span className="block text-[12.5px] text-fg-muted truncate">{t.lastMessage || (t.hasMedia ? "Picture" : "")}</span>
            </span>
            <span className="text-[11px] text-fg-subtle shrink-0 tabular-nums">{ago(t.lastAt, now)}</span>
            <span className="hidden sm:inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-brand-tint text-[12px] font-semibold text-brand-strong opacity-0 group-hover:opacity-100 transition-opacity shrink-0">Reply <ArrowRight className="w-3 h-3" /></span>
          </Link>
        ),
      });
    }
  }
  if (show("work") && canTasks) {
    for (const c of mine) {
      const late = isLate(c);
      const isToday = c.dueDate === today;
      queue.push({
        id: `task-${c.id}`, kind: "task", rank: late ? 0.5 : isToday ? 1.5 : 3, at: c.dueDate ? -Date.parse(`${c.dueDate}T12:00`) : -Infinity,
        node: (
          <div className="flex items-center gap-3 px-5 py-3 hover:bg-surface-2 transition-colors">
            <span className="w-9 h-9 flex items-center justify-center shrink-0">
              <button
                type="button"
                onClick={() => complete(c)}
                disabled={completing === c.id}
                aria-label={`Mark "${c.title}" done`}
                title="Mark done"
                className="group w-5 h-5 rounded-full border-2 border-line-strong hover:border-ink-green hover:bg-tint-green flex items-center justify-center transition-colors"
              >
                <Check className="w-3 h-3 text-ink-green opacity-0 group-hover:opacity-100" />
              </button>
            </span>
            <Link href="/tasks" className="min-w-0 flex-1">
              <span className="block text-sm font-semibold text-fg truncate">{c.title}</span>
              <span className="flex items-center gap-2 mt-0.5">
                <span className="text-[12px] text-fg-muted capitalize">{c.column.replace("-", " ")}</span>
                {(c.tags ?? []).length > 0 && <TagChips tags={c.tags} max={2} />}
              </span>
            </Link>
            <span className={`badge shrink-0 h-6 px-2.5 text-[12px] font-semibold ${late ? "badge-rose" : isToday ? "badge-amber" : "badge-neutral"}`}>
              {c.dueDateTbd || !c.dueDate ? "No date" : late ? "Overdue" : isToday ? "Today" : new Date(`${c.dueDate}T12:00`).toLocaleDateString([], { month: "short", day: "numeric" })}
            </span>
          </div>
        ),
      });
    }
  }
  queue.sort((a, b) => a.rank - b.rank || b.at - a.at);
  const kinds = new Set(queue.map((q) => q.kind));
  const shown = queue.filter((q) => filter === "all" || q.kind === filter);
  const LIMIT = 8;
  const visible = expanded ? shown : shown.slice(0, LIMIT);
  const queueReady = !canMessages || threads !== null;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_22rem] gap-5">
        {/* ── Focus: the ink card ── */}
        <section className="relative overflow-hidden rounded-[22px] ink-panel p-6 sm:p-7 flex flex-col gap-6">
          {/* Two soft lights in the corners, the site's orange and amber. */}
          <span aria-hidden className="pointer-events-none absolute -right-24 -bottom-32 w-[26rem] h-[26rem] rounded-full bg-brand/45 blur-[90px]" />
          <span aria-hidden className="pointer-events-none absolute -left-20 -top-28 w-72 h-72 rounded-full bg-ink-amber/25 blur-[80px]" />

          <div className="relative flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
            <div className="flex items-center gap-3.5 min-w-0 flex-1 basis-[17rem]">
              <PersonAvatar name={authUser?.displayName ?? ""} email={authUser?.email ?? ""} size="lg" tip={false} className="ring-2 ring-surface/20" />
              <div className="min-w-0">
                <p className="text-[11.5px] font-bold uppercase tracking-[0.1em] text-surface/60">
                  {new Date(now).toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}
                </p>
                <h1 className="font-display text-[24px] sm:text-[28px] leading-[1.25] font-bold tracking-[-0.02em] text-surface break-words">
                  {greeting(new Date(now).getHours())}{first ? `, ${first}` : ""}
                </h1>
              </div>
            </div>
            {actions.length > 0 && (
              <div className="hidden md:flex flex-wrap gap-1.5">
                {actions.map((a) => {
                  const cls = "inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-surface/10 hover:bg-surface/20 border border-surface/15 text-[13px] font-semibold text-surface transition-colors [&>svg]:w-4 [&>svg]:h-4";
                  const inner = <><a.Icon />{a.label}</>;
                  return a.href
                    ? <Link key={a.label} href={a.href} className={cls}>{inner}</Link>
                    : <button key={a.label} type="button" onClick={a.onClick} className={cls}>{inner}</button>;
                })}
              </div>
            )}
          </div>

          {/* The slideshow: a live call first, then what's waiting on you. */}
          <div
            className="relative flex-1 flex flex-col justify-end"
            onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
            onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
            aria-roledescription="carousel" aria-label="What's waiting on you"
          >
            {slide ? (
              <div key={slide.key} className={`slide-in ${isLive(slide.kind) ? "live-ring rounded-[16px] p-4 sm:p-5 -mx-1" : ""}`} aria-live={isLive(slide.kind) ? "polite" : "off"}>
                <div className="flex items-center justify-between gap-3">
                  <p className={`inline-flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.08em] ${isLive(slide.kind) ? "live-text" : "text-brand"}`}>
                    <span aria-hidden className="relative flex w-2 h-2">
                      <span className={`absolute inset-0 rounded-full animate-ping opacity-60 ${isLive(slide.kind) ? "live-bg" : "bg-brand"}`} />
                      <span className={`relative w-2 h-2 rounded-full ${isLive(slide.kind) ? "live-bg" : "bg-brand"}`} />
                    </span>
                    <span className={isLive(slide.kind) ? "" : "hidden sm:inline"}>{isLive(slide.kind) ? "Live" : "Up next"} · </span>{slide.eyebrow}
                  </p>
                  {count > 1 && (
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[12px] font-semibold text-surface/55 tabular-nums mr-1.5">{index + 1} of {count}</span>
                      <button type="button" onClick={() => go(-1)} data-tip="Previous" aria-label="Previous" className="w-8 h-8 rounded-full bg-surface/10 hover:bg-surface/20 border border-surface/15 text-surface flex items-center justify-center transition-colors"><ChevronLeft className="w-4 h-4" /></button>
                      <button type="button" onClick={() => go(1)} data-tip="Next" aria-label="Next" className="w-8 h-8 rounded-full bg-surface/10 hover:bg-surface/20 border border-surface/15 text-surface flex items-center justify-center transition-colors"><ChevronRight className="w-4 h-4" /></button>
                    </div>
                  )}
                </div>
                <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 mt-1.5">
                  <div className="min-w-0 flex items-start gap-3.5">
                    <span className={`hidden sm:flex w-11 h-11 rounded-2xl items-center justify-center shrink-0 mt-1 ${isLive(slide.kind) ? "live-bg live-ink" : "bg-surface/10 border border-surface/15 text-surface"}`}><slide.Icon className="w-5 h-5" /></span>
                    <div className="min-w-0">
                      <p className="font-display text-[24px] sm:text-[30px] leading-[1.25] font-bold tracking-[-0.02em] text-surface line-clamp-2">{slide.title}</p>
                      <p className="text-[14px] text-surface/70 mt-1 line-clamp-1">{slide.sub}</p>
                      <p className={`text-[13px] font-semibold mt-1.5 tabular-nums ${isLive(slide.kind) ? "live-text" : "text-surface/55"}`}>{slide.time}</p>
                    </div>
                  </div>
                  {slide.action && <div className="shrink-0">{slide.action}</div>}
                </div>
                {count > 1 && (
                  <div className="flex gap-1.5 mt-4" role="tablist" aria-label="Choose a card">
                    {slides.map((sl, i) => (
                      <button
                        key={sl.key} type="button" role="tab" aria-selected={i === index} aria-label={`${sl.eyebrow}: ${sl.title}`}
                        onClick={() => setNav({ i, live: liveKey })}
                        className={`h-1.5 rounded-full transition-all ${i === index ? "w-6 bg-surface" : isLive(sl.kind) ? "w-1.5 live-bg" : sl.kind === "call" ? "w-1.5 bg-brand" : "w-1.5 bg-surface/30 hover:bg-surface/50"}`}
                      />
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div>
                <p className="inline-flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.08em] text-brand"><Sparkles className="w-3.5 h-3.5" /> All clear</p>
                <p className="font-display text-[26px] sm:text-[32px] leading-tight font-bold tracking-[-0.02em] text-surface mt-2">Nothing is waiting on you.</p>
              </div>
            )}
          </div>

          {/* The day in four numbers. */}
          {facts.length > 0 && (
            <div className="relative grid rounded-[14px] bg-surface/[0.07] border border-surface/10 divide-x divide-surface/10" style={{ gridTemplateColumns: `repeat(${facts.length}, minmax(0, 1fr))` }}>
              {facts.map((f) => {
                const inner = (
                  <>
                    <span className={`block font-display text-[22px] font-bold leading-none tabular-nums ${f.warn ? "text-brand" : "text-surface"}`}>{f.value}</span>
                    <span className="block text-[12px] font-medium text-surface/60 mt-1.5">{f.label}</span>
                  </>
                );
                const cls = "px-3 sm:px-4 py-3 text-left min-w-0";
                return f.href
                  ? <Link key={f.label} href={f.href} className={`${cls} hover:bg-surface/[0.06] transition-colors`}>{inner}</Link>
                  : <div key={f.label} className={cls}>{inner}</div>;
              })}
            </div>
          )}
        </section>

        {/* ── Pulse ── */}
        {(canMessages || phone) && show("pulse") ? (
          <Panel title="Pulse" icon={<Activity />} tone="bg-brand-tint text-brand-strong" bodyClass="p-5 flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-3">
              {phone && (
                <div className="rounded-xl border border-line p-3.5">
                  <p className="flex items-center gap-1.5 text-[12px] font-semibold text-fg-muted"><span className="w-2 h-2 rounded-full bg-ink-blue" />Calls today</p>
                  <p className="font-display text-[26px] font-bold text-fg tabular-nums leading-tight mt-1">{recents ? pulse.callsToday : "–"}</p>
                  <p className="text-[12px] text-fg-muted mt-0.5 truncate">
                    {recents ? `${pulse.picked} picked up · ${missed.length} missed${pulse.made ? ` · ${pulse.made} made` : ""}` : "Loading…"}
                  </p>
                </div>
              )}
              {canMessages && (
                <div className={`rounded-xl border border-line p-3.5 flex items-center gap-3 ${phone ? "" : "col-span-2"}`}>
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 text-[12px] font-semibold text-fg-muted"><span className="w-2 h-2 rounded-full bg-brand" />Texts today</p>
                    <p className="font-display text-[26px] font-bold text-fg tabular-nums leading-tight mt-1">{threads ? pulse.todays : "–"}</p>
                    <p className="text-[12px] text-fg-muted mt-0.5 truncate">{pulse.todays ? `${pulse.answered} answered` : "None yet"}</p>
                  </div>
                </div>
              )}
            </div>
            <div>
              <div className="flex items-baseline justify-between mb-3 gap-3">
                <p className="text-sm font-semibold text-fg">Last 7 days</p>
                <p className="flex items-center gap-3 text-[11.5px] text-fg-muted">
                  {canMessages && <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-brand" />Texts</span>}
                  {phone && <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-sm bg-ink-blue" />Calls</span>}
                </p>
              </div>
              {threads || recents ? <WeekBars days={pulse.days} /> : <div className="h-28 rounded-lg bg-surface-3 animate-pulse" />}
              <p className="text-[11px] text-fg-subtle mt-2 tabular-nums">{pulse.week} in 7 days · updates every 30 seconds</p>
            </div>
          </Panel>
        ) : (
          show("schedule") && (
            <Panel title="Today" href="/calendar" icon={<CalendarDays />} tone="bg-tint-amber text-ink-amber" bodyClass="p-5">
              <TodaySchedule cards={cards} />
            </Panel>
          )
        )}
      </div>

      {/* Calls in progress, for whoever can see the Inbox; only while
          someone is actually on the phone. */}
      {show("livecalls") && hasPageAccess("/inbox", access) && (authUser?.isUnrestricted || hasPageOption("calls.everyone", authUser)) && (
        <LiveCalls
          hideWhenEmpty
          names={threads?.names}
          person={(d) => threads?.contacts[d.slice(-10)]?.name || formatPhone(d) || d}
        />
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_22rem] gap-5 items-start">
        {/* ── Your queue ── */}
        {show("queue") && (
        <Panel
          title="Your queue"
          icon={<Inbox />}
          tone="bg-fill-strong text-fg"
          count={queue.length}
          action={canTasks ? (
            <button type="button" onClick={() => setAdding(true)} className="btn btn-ghost btn-sm"><Plus /> Task</button>
          ) : undefined}
        >
          {queue.length > 0 && kinds.size > 1 && (
            <div className="flex gap-1.5 px-5 py-3 border-b border-line-soft overflow-x-auto">
              {FILTERS.filter((f) => f.key === "all" || kinds.has(f.key)).map((f) => {
                const n = f.key === "all" ? queue.length : queue.filter((q) => q.kind === f.key).length;
                const on = filter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    onClick={() => { setFilter(f.key); setExpanded(false); }}
                    className={`inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full text-[13px] font-semibold whitespace-nowrap transition-colors ${on ? "bg-fg text-surface" : "bg-surface-3 text-fg-muted hover:text-fg"}`}
                  >
                    {f.label}
                    <span className={`tabular-nums text-[11.5px] ${on ? "text-surface/70" : "text-fg-subtle"}`}>{n}</span>
                  </button>
                );
              })}
            </div>
          )}
          {!queueReady ? (
            <div className="divide-y divide-line-soft">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="flex items-center gap-3 px-5 py-3">
                  <span className="w-9 h-9 rounded-full bg-surface-3 animate-pulse" />
                  <span className="flex-1 space-y-1.5"><span className="block h-3 w-32 rounded bg-surface-3 animate-pulse" /><span className="block h-2.5 w-56 rounded bg-surface-3 animate-pulse" /></span>
                </div>
              ))}
            </div>
          ) : shown.length === 0 ? (
            <Empty icon={Sparkles} text="Nothing waiting. Every call, text and task is handled." />
          ) : (
            <ul className="divide-y divide-line-soft">
              {visible.map((q) => <li key={q.id}>{q.node}</li>)}
              {shown.length > LIMIT && (
                <li>
                  <button type="button" onClick={() => setExpanded((v) => !v)} className="w-full px-5 py-3 text-[13px] font-semibold text-brand-strong hover:bg-surface-2 transition-colors text-left">
                    {expanded ? "Show fewer" : `Show ${Math.min(shown.length - LIMIT, 40)} more`}
                  </button>
                </li>
              )}
            </ul>
          )}
        </Panel>
        )}

        {/* ── Right rail ── */}
        <div className="space-y-5">
          {canMessages && show("schedule") && (
            <Panel title="Today" href="/calendar" icon={<CalendarDays />} tone="bg-tint-amber text-ink-amber" bodyClass="p-5">
              <TodaySchedule cards={cards} />
            </Panel>
          )}
          {show("notes") && canNotes && (
            <Panel title="Notes" href="/notes" icon={<StickyNote />} tone="bg-tint-pink text-ink-pink">
              {myNotes.length === 0 ? (
                <Empty icon={StickyNote} text="Nothing written down yet." />
              ) : (
                <div className="p-4 space-y-2.5">
                  {[...myNotes].sort((x, y) => Number(Boolean(y.pinned)) - Number(Boolean(x.pinned)) || y.updatedAt.localeCompare(x.updatedAt)).slice(0, 3).map((n) => (
                    <Link
                      key={n.id}
                      href={`/notes?note=${encodeURIComponent(n.id)}`}
                      className={`block rounded-[14px] border border-line px-4 py-3 hover:border-line-strong hover:shadow-sm transition-[border-color,box-shadow] ${NOTE_TINT[n.color ?? ""] ?? "bg-surface"}`}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-fg truncate">{n.title || "Untitled"}</span>
                        <span className="text-[11px] text-fg-subtle shrink-0">{ago(Date.parse(n.updatedAt), now)}</span>
                      </span>
                      <span className="block text-[12.5px] text-fg-muted line-clamp-2 mt-0.5 whitespace-pre-line">{n.body || "No text"}</span>
                    </Link>
                  ))}
                </div>
              )}
            </Panel>
          )}
          {dueToday.length > 0 && (
            <p className="text-[12px] text-fg-subtle px-1">{dueToday.length} task{dueToday.length === 1 ? "" : "s"} due today.</p>
          )}
        </div>
      </div>

      {adding && (
        <AddTaskDrawer
          open
          onClose={() => setAdding(false)}
          initial={{}}
          onAdd={async (card) => {
            try {
              await addTask({ ...card, createdBy: authUser?.accessEmployeeId ?? undefined });
              toast.success("Task added.");
              setAdding(false);
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Couldn't add the task");
            }
          }}
        />
      )}
    </div>
  );
}
