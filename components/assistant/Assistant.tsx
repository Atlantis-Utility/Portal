"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, ArrowUp, CalendarClock, Check, CheckCircle2, ChevronDown, Clock, History, Loader2, Maximize2, MessageSquarePlus, Minimize2, Mic, PencilLine, PhoneCall, PhoneForwarded, Sparkles, Square, Trash2, Volume2, X } from "lucide-react";
import CallFlow from "@/components/pbx/CallFlow";
import { flowPaths } from "@/lib/pbx/flow";

/**
 * The assistant: one chat, typed or spoken, from the top bar of every page
 * (and the ERP's, through its own proxy at `endpoint`). It looks things up
 * by itself; anything that changes something comes back as a card with
 * "Do it" (lib/ai/assistant.ts, lib/ai/act.ts). Conversations are saved per
 * person (lib/ai/chats.ts), so earlier ones can be opened from History in
 * either app. Voice is the browser's own speech recognition, so there's
 * nothing to set up; browsers without it just don't show the microphone.
 */

interface Proposal { id: string; kind: string; title: string; lines: string[]; input: Record<string, unknown> }
interface Job {
  id: number; status: string; title?: string; account_id: string; account_name?: string;
  flow_before?: string; flow_after?: string; plan?: Array<{ what?: string; why?: string }>; steps?: unknown[];
  ai?: { understood?: string; cannot_do?: string[]; questions?: string[]; problems?: string[]; diagram_before?: unknown[]; diagram_during?: unknown[] };
  start_at?: string | null; revert_by?: string | null;
}
interface Outcome { state: "working" | "done" | "failed" | "cancelled"; message?: string; job?: Job; jobState?: "working" | "revising" | "approved" | "discarded" | "failed"; jobMessage?: string }
interface Msg { id: string; role: "user" | "assistant"; text: string; proposals?: Proposal[]; error?: boolean; context?: string; pending?: boolean; since?: number }
interface ChatSummary { id: string; title: string; updated_at: string }

/** Conversations by when they were last used, newest first, like a chat app's list. */
function groupChats(chats: ChatSummary[]): Array<{ label: string; chats: ChatSummary[] }> {
  const day = 86_400_000;
  const start = new Date(); start.setHours(0, 0, 0, 0);
  const today = start.getTime();
  const order = ["Today", "Yesterday", "Previous 7 days", "Previous 30 days", "Older"];
  const out = new Map<string, ChatSummary[]>();
  for (const c of [...chats].sort((a, b) => b.updated_at.localeCompare(a.updated_at))) {
    const t = new Date(c.updated_at).getTime();
    const label = t >= today ? "Today" : t >= today - day ? "Yesterday" : t >= today - 7 * day ? "Previous 7 days" : t >= today - 30 * day ? "Previous 30 days" : "Older";
    out.set(label, [...(out.get(label) ?? []), c]);
  }
  return order.filter((l) => out.has(l)).map((label) => ({ label, chats: out.get(label)! }));
}

const STORE = "assistant.chat";
/** How long an answer may stay pending before the panel gives up on it. */
const PENDING_LIMIT = 6 * 60_000;

/** What it says while it works, a different one every few seconds. */
const THINKING = [
  "Dialing in", "Checking the switchboard", "Untangling phone cords", "Consulting the call logs",
  "Rummaging through voicemail", "Putting it on hold, briefly", "Pressing 1 for answers", "Paging the right extension",
  "Flipping through the Rolodex", "Waking up the phone system", "Reading the fine print", "Lining up the details",
  "Asking around the office", "Connecting the dots", "Warming up the line", "Shuffling the schedule",
  "Double-checking the numbers", "Following the call flow", "Tuning out the hold music", "Polishing the answer",
];
const uid = () => Math.random().toString(36).slice(2, 10);
/** When something was sent; only ever called from event handlers. */
const stamp = () => Date.now();
const newChatId = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "00000000-0000-4000-8000-" + Date.now().toString(16).padStart(12, "0").slice(-12));

type Recognition = {
  lang: string; interimResults: boolean; continuous: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start: () => void; stop: () => void;
};
function speechApi(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function when(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function ago(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1 && new Date().toDateString() === d.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (days < 7) return d.toLocaleDateString(undefined, { weekday: "short" });
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A saved conversation reopened: anything that was mid-flight when it was saved shows as not done. */
function settled(outcomes: Record<string, Outcome>): Record<string, Outcome> {
  const out: Record<string, Outcome> = {};
  for (const [k, o] of Object.entries(outcomes ?? {})) {
    if (o.state === "working") continue;
    out[k] = o.jobState === "working" || o.jobState === "revising" ? { ...o, jobState: undefined } : o;
  }
  return out;
}

interface Saved { chatId: string; msgs: Msg[]; outcomes: Record<string, Outcome> }
function restore(): Saved {
  const blank = { chatId: newChatId(), msgs: [], outcomes: {} };
  if (typeof window === "undefined") return blank;
  try {
    const raw = JSON.parse(sessionStorage.getItem(STORE) ?? "null") as Partial<Saved> | Msg[] | null;
    if (!raw || Array.isArray(raw)) return blank;
    return { chatId: raw.chatId || blank.chatId, msgs: raw.msgs ?? [], outcomes: settled(raw.outcomes ?? {}) };
  } catch { return blank; }
}

export default function Assistant({ endpoint = "/api/ai" }: { endpoint?: string }) {
  const [open, setOpen] = useState(false);
  // Side panel or the whole window; remembered on this computer.
  const [wide, setWide] = useState(() => typeof window !== "undefined" && localStorage.getItem("assistant.wide") === "1");
  function toggleWide() {
    setWide((w) => {
      try { localStorage.setItem("assistant.wide", w ? "0" : "1"); } catch { /* private mode */ }
      return !w;
    });
  }
  // In full screen the conversation keeps a readable width in the middle.
  const gutter = wide ? "sm:px-[max(1.5rem,calc((100%-48rem)/2))]" : "";
  const [info, setInfo] = useState<{ enabled: boolean; staff: boolean; name: string; reason?: string } | null>(null);
  const [initial] = useState(restore);
  const [chatId, setChatId] = useState(initial.chatId);
  const [msgs, setMsgs] = useState<Msg[]>(initial.msgs);
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>(initial.outcomes);
  const [view, setView] = useState<"chat" | "history">("chat");
  const [chats, setChats] = useState<ChatSummary[] | null>(null);
  const [historyNote, setHistoryNote] = useState("");
  const [draft, setDraft] = useState("");
  const [listening, setListening] = useState(false);
  const recog = useRef<Recognition | null>(null);
  const heard = useRef("");
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [voice] = useState(() => Boolean(speechApi()));
  const pending = msgs.find((m) => m.pending);
  const busy = Boolean(pending);
  const [word, setWord] = useState(() => Math.floor(Math.random() * THINKING.length));

  // While an answer is pending (sent from here, or found pending in a saved
  // conversation), keep checking the saved conversation: the server works it
  // out in the background and saves it there, tab open or not.
  const pendingId = pending?.id;
  const pendingSince = pending?.since;
  useEffect(() => {
    if (!pendingId) return;
    let live = true;
    const spin = setInterval(() => setWord((w) => (w + 1 + Math.floor(Math.random() * 3)) % THINKING.length), 2600);
    const look = setInterval(async () => {
      if (pendingSince && Date.now() - pendingSince > PENDING_LIMIT) {
        setMsgs((m) => m.map((x) => (x.id === pendingId ? { id: x.id, role: "assistant", text: "That took too long. Try asking again.", error: true } : x)));
        return;
      }
      const res = await fetch(`${endpoint}/chats/${chatId}`).catch(() => null);
      const data = res?.ok ? await res.json().catch(() => null) : null;
      const found = (Array.isArray(data?.messages) ? data.messages : []).find((x: Msg) => x?.id === pendingId) as Msg | undefined;
      if (live && found && !found.pending) setMsgs((m) => m.map((x) => (x.id === pendingId ? found : x)));
    }, 1500);
    return () => { live = false; clearInterval(spin); clearInterval(look); };
  }, [pendingId, pendingSince, chatId, endpoint]);

  // Keep this tab's conversation, and save it for History (quietly: a failed
  // save never gets in the way of the chat).
  useEffect(() => {
    try { sessionStorage.setItem(STORE, JSON.stringify({ chatId, msgs: msgs.slice(-60), outcomes })); } catch { /* full */ }
    if (!msgs.length) return;
    const title = msgs.find((m) => m.role === "user")?.text ?? "Conversation";
    const t = setTimeout(() => {
      fetch(`${endpoint}/chats/${chatId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, messages: msgs.slice(-80), outcomes }),
      }).catch(() => {});
    }, 800);
    return () => clearTimeout(t);
  }, [chatId, msgs, outcomes, endpoint]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [msgs, outcomes, busy, view]);

  // Whether it's turned on for this account (Settings -> Workspace): the
  // button doesn't show at all until it is.
  useEffect(() => {
    let live = true;
    const load = () => {
      fetch(endpoint + "/chat")
        .then(async (r) => { const d = await r.json().catch(() => ({})); if (live) setInfo(r.ok ? d : { enabled: false, staff: false, name: "", reason: d.error }); })
        .catch(() => {});
    };
    load();
    window.addEventListener("assistant-setting", load);
    return () => { live = false; window.removeEventListener("assistant-setting", load); };
  }, [endpoint]);
  const on = Boolean(info?.enabled);

  // Ctrl/Cmd + J opens it from anywhere; Escape closes it.
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);

  function openPanel() {
    setOpen(true);
    setTimeout(() => box.current?.focus(), 50);
  }

  /**
   * What the model sees of the conversation: the words, what happened to each
   * card, and (for the last few answers) what it looked up, so a follow-up
   * like "text him" or "and the day after?" carries on from the same thread.
   */
  function history(list: Msg[]) {
    const recent = new Set(list.filter((m) => m.role === "assistant" && m.context).slice(-4).map((m) => m.id));
    return list.filter((m) => !m.pending).map((m) => {
      let content = m.text;
      for (const p of m.proposals ?? []) {
        const o = outcomes[p.id];
        const job = o?.job ? ` (plan #${o.job.id} for ${o.job.account_name ?? "the customer"}, customer_id ${o.job.account_id})` : "";
        content += `\n[Proposed: ${p.title}; ${p.lines.join("; ")}${job}${o ? ` (${o.state}${o.message ? `: ${o.message}` : ""}${o.jobMessage ? `; ${o.jobMessage}` : ""})` : " (not yet confirmed)"}]`;
      }
      if (recent.has(m.id)) content += `\n<looked_up>\n${m.context}\n</looked_up>`;
      return { role: m.role, content };
    });
  }

  async function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    const mine: Msg = { id: uid(), role: "user", text: t };
    const waiting: Msg = { id: uid(), role: "assistant", text: "", pending: true, since: stamp() };
    const asked = [...msgs, mine];
    const next = [...asked, waiting];
    setMsgs(next);
    setDraft("");
    setView("chat");
    const title = next.find((m) => m.role === "user")?.text ?? "Conversation";
    const answer = (reply: Msg) => setMsgs((m) => m.map((x) => (x.id === waiting.id ? { ...reply, id: waiting.id } : x)));
    try {
      const res = await fetch(endpoint + "/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The conversation goes along so the server can save the answer into
        // it, even if this tab is closed before it's ready.
        body: JSON.stringify({ turns: history(asked).slice(-30), chat: { id: chatId, title, messages: next.slice(-80), outcomes, pending_id: waiting.id } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
      if (data.pending) return; // the effect above picks the answer up
      answer({ id: waiting.id, role: "assistant", text: data.reply || "", proposals: data.proposals ?? [], context: typeof data.context === "string" ? data.context : undefined });
    } catch (e) {
      answer({ id: waiting.id, role: "assistant", text: e instanceof Error ? e.message : "Something went wrong.", error: true });
    }
  }

  async function act(p: Proposal, kind = p.kind, input = p.input) {
    if (kind === "cancel") { setOutcomes((o) => ({ ...o, [p.id]: { state: "cancelled" } })); return; }
    const phoneStep = kind === "phone_approve" || kind === "phone_discard" || kind === "phone_revise";
    setOutcomes((o) => ({ ...o, [p.id]: phoneStep ? { ...o[p.id], jobState: kind === "phone_revise" ? "revising" : "working", jobMessage: undefined } : { state: "working" } }));
    try {
      const res = await fetch(endpoint + "/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, input }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That didn't work.");
      setOutcomes((o) => {
        if (kind === "phone_discard") return { ...o, [p.id]: { ...o[p.id], jobState: "discarded", jobMessage: data.message } };
        if (kind === "phone_approve") return { ...o, [p.id]: { ...o[p.id], job: data.job ?? o[p.id]?.job, jobState: data.ok ? "approved" : "failed", jobMessage: data.message } };
        if (kind === "phone_revise") return { ...o, [p.id]: { ...o[p.id], job: data.job ?? o[p.id]?.job, jobState: undefined, jobMessage: undefined } };
        return { ...o, [p.id]: { state: data.ok ? "done" : "failed", message: data.message, job: data.job } };
      });
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : "That didn't work.";
      // A plan that couldn't be updated is still there to approve or change.
      setOutcomes((o) => ({ ...o, [p.id]: phoneStep ? { ...o[p.id], jobState: kind === "phone_revise" ? undefined : "failed", jobMessage: message } : { state: "failed", message } }));
      return false;
    }
  }

  function listen() {
    if (listening) { recog.current?.stop(); return; }
    const Api = speechApi();
    if (!Api) return;
    const r = new Api();
    r.lang = navigator.language || "en-US";
    r.interimResults = true;
    r.continuous = false;
    heard.current = "";
    const before = draft ? draft.trim() + " " : "";
    r.onresult = (e) => {
      let finals = "", interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finals += res[0].transcript; else interim += res[0].transcript;
      }
      heard.current = (before + finals).trim();
      setDraft((before + finals + interim).trimStart());
    };
    r.onerror = () => setListening(false);
    r.onend = () => {
      setListening(false);
      recog.current = null;
      // Spoken requests go straight in: anything that changes something
      // still waits on "Do it".
      if (heard.current) send(heard.current);
    };
    recog.current = r;
    setListening(true);
    r.start();
  }

  function newChat() {
    setChatId(newChatId());
    setMsgs([]);
    setOutcomes({});
    setDraft("");
    setView("chat");
    setTimeout(() => box.current?.focus(), 50);
  }

  async function showHistory() {
    setView("history");
    await loadChats();
  }

  async function loadChats() {
    setHistoryNote("");
    try {
      const res = await fetch(endpoint + "/chats");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't load earlier conversations.");
      setChats(data.chats ?? []);
      if (data.missing) setHistoryNote("Saved conversations aren't set up yet. An administrator needs to finish the setup.");
    } catch (e) {
      setChats([]);
      setHistoryNote(e instanceof Error ? e.message : "Couldn't load earlier conversations.");
    }
  }

  async function openChat(id: string) {
    try {
      const res = await fetch(`${endpoint}/chats/${id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Couldn't open that conversation.");
      setChatId(id);
      setMsgs(Array.isArray(data.messages) ? data.messages : []);
      setOutcomes(settled(data.outcomes ?? {}));
      setView("chat");
    } catch (e) {
      setHistoryNote(e instanceof Error ? e.message : "Couldn't open that conversation.");
    }
  }

  async function removeChat(id: string) {
    setChats((c) => (c ?? []).filter((x) => x.id !== id));
    fetch(`${endpoint}/chats/${id}`, { method: "DELETE" }).catch(() => {});
    if (id === chatId) { setChatId(newChatId()); setMsgs([]); setOutcomes({}); }
  }

  // Full screen keeps the conversation list on the left, like a chat app;
  // it refreshes as conversations are added or renamed.
  useEffect(() => {
    if (!open || !wide) return;
    const t = setTimeout(() => { void loadChats(); }, msgs.length ? 1500 : 0);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, wide, msgs.length]);

  const examples = [
    "What's on my calendar today?",
    "Who called me today?",
    "Remind me to call back The Wharf tomorrow at 10",
    "Text John that I'm running 10 minutes late",
    ...(info?.staff ? ["Close Hammerhead's phones on Christmas Day"] : []),
  ];

  const historyList = (
    <div className="space-y-3">
      {historyNote && <p className="rounded-xl border border-line bg-surface-2 p-3 text-[13px] text-fg-muted">{historyNote}</p>}
      {chats === null && <div className="flex items-center gap-2 text-[13px] text-fg-muted"><Loader2 className="w-4 h-4 animate-spin" /> Loading…</div>}
      {chats && chats.length === 0 && !historyNote && <p className="pt-4 text-center text-[13px] text-fg-muted">No earlier conversations yet.</p>}
      {chats && chats.length > 0 && (
        <ul className="divide-y divide-line-soft rounded-xl border border-line overflow-hidden">
          {chats.map((c) => (
            <li key={c.id} className={`group flex items-center gap-2 px-3 py-2.5 hover:bg-surface-2 transition-colors ${c.id === chatId ? "bg-surface-2" : ""}`}>
              <button className="min-w-0 flex-1 text-left" onClick={() => openChat(c.id)}>
                <span className="block truncate text-[13.5px] font-medium text-fg">{c.title || "Conversation"}</span>
                <span className="block text-[11.5px] text-fg-subtle">{ago(c.updated_at)}{c.id === chatId ? " · open now" : ""}</span>
              </button>
              <button className="btn btn-ghost btn-icon btn-sm opacity-60 group-hover:opacity-100" onClick={() => removeChat(c.id)} data-tip="Delete conversation" aria-label="Delete conversation"><Trash2 className="w-3.5 h-3.5" /></button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  const groups = groupChats(chats ?? []);
  const sidebar = (
    <aside className="hidden sm:flex w-72 shrink-0 flex-col border-r border-line bg-surface-2/60">
      <div className="flex items-center gap-2 px-4 h-14 shrink-0 border-b border-line">
        <span className="grid place-items-center w-8 h-8 rounded-full bg-brand-tint text-brand-strong"><Sparkles className="w-4 h-4" /></span>
        <h2 className="font-display text-[15px] font-bold text-fg">Assistant</h2>
      </div>
      <div className="p-3 shrink-0">
        <button className="btn btn-secondary w-full justify-start" onClick={newChat}><MessageSquarePlus className="w-4 h-4" /> New conversation</button>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 pb-3" aria-label="Earlier conversations">
        {historyNote && <p className="mx-1 rounded-lg border border-line bg-surface p-2.5 text-[12px] text-fg-muted">{historyNote}</p>}
        {chats === null && <div className="flex items-center gap-2 px-2 py-2 text-[12.5px] text-fg-muted"><Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading…</div>}
        {chats && chats.length === 0 && !historyNote && <p className="px-2 py-2 text-[12.5px] text-fg-subtle">Your conversations will show here.</p>}
        {groups.map((g) => (
          <div key={g.label} className="mt-3 first:mt-0">
            <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{g.label}</p>
            <ul className="space-y-0.5">
              {g.chats.map((c) => (
                <li key={c.id} className={`group flex items-center rounded-lg transition-colors ${c.id === chatId ? "bg-surface shadow-sm" : "hover:bg-surface"}`}>
                  <button className="min-w-0 flex-1 px-2.5 py-2 text-left" onClick={() => openChat(c.id)} aria-current={c.id === chatId || undefined}>
                    <span className={`block truncate text-[13px] ${c.id === chatId ? "font-semibold text-fg" : "text-fg"}`}>{c.title || "Conversation"}</span>
                  </button>
                  <button className="btn btn-ghost btn-icon btn-sm mr-1 opacity-0 group-hover:opacity-100 focus:opacity-100" onClick={() => removeChat(c.id)} data-tip="Delete conversation" aria-label="Delete conversation"><Trash2 className="w-3.5 h-3.5" /></button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );

  const panel = (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-label="Assistant">
      <div className="absolute inset-0 bg-black/20 backdrop-blur-[1px]" onClick={() => setOpen(false)} />
      <section className={`relative flex h-full w-full bg-surface shadow-2xl ${wide ? "" : "sm:w-[440px] border-l border-line"}`}>
        {wide && sidebar}
        <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center gap-1.5 border-b border-line px-4 h-14 shrink-0">
          {view === "history" ? (
            <button className="btn btn-ghost btn-icon -ml-1.5" onClick={() => setView("chat")} data-tip="Back to the conversation" aria-label="Back"><ArrowLeft className="w-4 h-4" /></button>
          ) : (
            <span className="grid place-items-center w-8 h-8 rounded-full bg-brand-tint text-brand-strong mr-0.5"><Sparkles className="w-4 h-4" /></span>
          )}
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-[15px] font-bold text-fg leading-tight">{view === "history" ? "Earlier conversations" : "Assistant"}</h2>
            <p className="text-[11.5px] text-fg-muted leading-tight truncate">{view === "history" ? "Saved for you in the portal and the ERP." : "Type or speak. Nothing changes until you confirm."}</p>
          </div>
          {view === "chat" && <button className={`btn btn-ghost btn-icon ${wide ? "sm:hidden" : ""}`} onClick={showHistory} data-tip="Earlier conversations" aria-label="Earlier conversations"><History className="w-4 h-4" /></button>}
          <button className={`btn btn-ghost btn-icon ${wide ? "sm:hidden" : ""}`} onClick={newChat} data-tip="New conversation" aria-label="New conversation"><MessageSquarePlus className="w-4 h-4" /></button>
          <button className="btn btn-ghost btn-icon hidden sm:inline-flex" onClick={toggleWide} data-tip={wide ? "Back to the side panel" : "Full screen"} aria-label={wide ? "Exit full screen" : "Full screen"} aria-pressed={wide}>
            {wide ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
          <button className="btn btn-ghost btn-icon" onClick={() => setOpen(false)} data-tip="Close (Esc)" aria-label="Close"><X className="w-4 h-4" /></button>
        </header>

        <div ref={scroller} className={`flex-1 overflow-y-auto px-4 py-4 space-y-4 ${gutter}`}>
          {view === "history" ? historyList : (
            <>
              {info && !info.enabled && (
                <div className="rounded-xl border border-line bg-surface-2 p-3 text-[13px] text-fg-muted">{info.reason || "AI features aren't switched on yet. An administrator needs to turn them on before the assistant can answer."}</div>
              )}
              {msgs.length === 0 && (
                <div className="pt-6">
                  <p className="font-display text-[20px] font-bold text-fg">Hi{info?.name ? ` ${info.name.split(" ")[0]}` : ""}, how can I help?</p>
                  <p className="mt-1 text-[13px] text-fg-muted">Ask about your calls, texts, tasks and calendar, or tell me what to do: add a task, text someone, save a contact{info?.staff ? ", change a customer's phone system" : ""}.</p>
                  <div className="mt-4 flex flex-col items-start gap-2">
                    {examples.map((x) => (
                      <button key={x} className="rounded-full border border-line bg-surface px-3 py-1.5 text-left text-[13px] text-fg hover:bg-surface-2 hover:border-line-strong transition-colors" onClick={() => send(x)} disabled={busy || info?.enabled === false}>{x}</button>
                    ))}
                  </div>
                </div>
              )}

              {msgs.map((m) => (
                <div key={m.id} className={m.role === "user" ? "flex justify-end" : ""}>
                  {m.role === "user" ? (
                    <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand px-3.5 py-2 text-[14px] text-white">{m.text}</p>
                  ) : (
                    m.pending ? (
                      <div>
                        <p className="flex items-center gap-2 text-[13px] text-fg-muted" aria-live="polite">
                          <Sparkles className="w-4 h-4 text-brand-strong animate-pulse" />
                          <span key={word} className="animate-[slideIn_.3s_ease]">{THINKING[word]}…</span>
                        </p>
                        <p className="mt-1 pl-6 text-[11.5px] text-fg-subtle">You can close this. The answer will be waiting in History.</p>
                      </div>
                    ) : (
                    <div className="space-y-2.5">
                      {m.text && (m.error ? <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-ink-rose">{m.text}</p> : <Reply text={m.text} />)}
                      {(m.proposals ?? []).map((p) => <ProposalCard key={p.id} p={p} outcome={outcomes[p.id]} onAct={act} />)}
                    </div>
                    )
                  )}
                </div>
              ))}
            </>
          )}
        </div>

        {view === "chat" && (
          <form
            className={`border-t border-line p-3 shrink-0 ${gutter}`}
            onSubmit={(e) => { e.preventDefault(); send(draft); }}
          >
            <div className={`flex items-end gap-2 rounded-2xl border bg-surface px-2 py-1.5 transition-colors ${listening ? "border-brand" : "border-line focus-within:border-line-strong"}`}>
              <textarea
                ref={box}
                rows={1}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(draft); } }}
                placeholder={listening ? "Listening…" : "Ask or tell me what to do"}
                className="max-h-40 min-h-[36px] flex-1 resize-none bg-transparent px-1.5 py-2 text-[14px] text-fg outline-none placeholder:text-fg-faint field-sizing-content"
                disabled={info?.enabled === false}
              />
              {voice && (
                <button
                  type="button"
                  onClick={listen}
                  className={`btn btn-icon shrink-0 ${listening ? "btn-primary animate-pulse" : "btn-ghost"}`}
                  data-tip={listening ? "Stop listening" : "Speak"}
                  aria-label={listening ? "Stop listening" : "Speak"}
                  disabled={busy || info?.enabled === false}
                >
                  {listening ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}
              <button type="submit" className="btn btn-primary btn-icon shrink-0" disabled={busy || !draft.trim()} data-tip="Send (Enter)" aria-label="Send">
                <ArrowUp className="w-4 h-4" />
              </button>
            </div>
          </form>
        )}
        </div>
      </section>
    </div>
  );

  if (!on) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : openPanel())}
        className="btn btn-ghost btn-sm gap-1.5 shrink-0"
        data-tip="Assistant (Ctrl+J)"
        aria-label="Assistant"
      >
        <Sparkles className="w-4 h-4 text-brand-strong" />
        <span className="hidden lg:inline">Ask</span>
      </button>
      {open && typeof document !== "undefined" && createPortal(panel, document.body)}
    </>
  );
}

type OnAct = (p: Proposal, kind?: string, input?: Record<string, unknown>) => Promise<boolean | undefined> | void;

function ProposalCard({ p, outcome, onAct }: { p: Proposal; outcome?: Outcome; onAct: OnAct }) {
  const state = outcome?.state;
  const job = outcome?.job;
  if (p.kind === "phone_change") return <PhoneChangeCard p={p} outcome={outcome} onAct={onAct} />;
  return (
    <div className="rounded-xl border border-line bg-surface shadow-xs overflow-hidden">
      <div className="px-3.5 pt-3 pb-2.5">
        <p className="text-[13.5px] font-semibold text-fg">{p.title}</p>
        <ul className="mt-1.5 space-y-0.5">
          {p.lines.map((l, i) => <li key={i} className="text-[12.5px] text-fg-muted whitespace-pre-wrap">{l}</li>)}
        </ul>
      </div>
      <div className="flex items-center gap-2 border-t border-line-soft bg-surface-2 px-3.5 py-2">
        {!state && (
          <>
            <button className="btn btn-primary btn-sm" onClick={() => onAct(p)}>Do it</button>
            <button className="btn btn-ghost btn-sm" onClick={() => onAct({ ...p }, "cancel")}>Cancel</button>
          </>
        )}
        {state === "working" && <span className="flex items-center gap-2 text-[12.5px] text-fg-muted"><Loader2 className="w-3.5 h-3.5 animate-spin" />Doing it…</span>}
        {state === "done" && <span className="flex items-center gap-1.5 text-[12.5px] text-ink-green"><Check className="w-3.5 h-3.5" />{outcome?.message}</span>}
        {state === "failed" && <span className="text-[12.5px] text-ink-rose">{outcome?.message}</span>}
        {state === "cancelled" && <span className="text-[12.5px] text-fg-subtle">Cancelled.</span>}
      </div>
      {job && <PlanView p={p} job={job} outcome={outcome!} onAct={onAct} />}
    </div>
  );
}

/** A phone-system request: the customer and what was asked, then (once planned) the plan itself. */
function PhoneChangeCard({ p, outcome, onAct }: { p: Proposal; outcome?: Outcome; onAct: OnAct }) {
  const [full, setFull] = useState(false);
  const state = outcome?.state;
  const job = outcome?.job;
  const customer = job?.account_name || p.title.replace(/^Phone system:\s*/, "");
  const request = String(p.input.request ?? "").trim();
  return (
    <div className="rounded-xl border border-line bg-surface shadow-xs overflow-hidden">
      <div className="flex items-center gap-2.5 border-b border-line-soft px-3.5 py-2.5">
        <span className="grid place-items-center w-7 h-7 rounded-lg bg-brand-tint text-brand-strong shrink-0"><PhoneCall className="w-3.5 h-3.5" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle leading-tight">Phone-system change</p>
          <p className="truncate text-[13.5px] font-semibold text-fg leading-tight">{customer}</p>
        </div>
        {job && <JobBadge job={job} outcome={outcome!} />}
      </div>

      {request && (!job || full) && (
        <div className="px-3.5 pt-3">
          <p className="field-label">Request</p>
          <p className={`border-l-2 border-line pl-2.5 text-[12.5px] leading-relaxed text-fg-muted whitespace-pre-wrap ${full ? "" : "line-clamp-4"}`}>{request}</p>
        </div>
      )}
      {request && (job || request.length > 220) && (
        <div className="px-3.5 pt-1.5">
          <button type="button" className="flex items-center gap-1 text-[12px] font-medium text-fg-muted hover:text-fg" onClick={() => setFull((f) => !f)} aria-expanded={full}>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${full ? "rotate-180" : ""}`} />{full ? "Hide request" : job ? "Show request" : "Show full request"}
          </button>
        </div>
      )}

      {!job && (
        <div className="px-3.5 py-3">
          {!state && (
            <>
              <div className="flex items-center gap-2">
                <button className="btn btn-primary btn-sm" onClick={() => onAct(p)}>Make a plan</button>
                <button className="btn btn-ghost btn-sm" onClick={() => onAct({ ...p }, "cancel")}>Cancel</button>
              </div>
              <p className="mt-2 text-[11.5px] text-fg-subtle">The assistant studies their setup first. Nothing changes until you approve the plan.</p>
            </>
          )}
          {state === "working" && <span className="flex items-center gap-2 text-[12.5px] text-fg-muted"><Loader2 className="w-3.5 h-3.5 animate-spin" />Studying their phone system and planning. This takes a minute or two.</span>}
          {state === "failed" && <span className="text-[12.5px] text-ink-rose">{outcome?.message}</span>}
          {state === "cancelled" && <span className="text-[12.5px] text-fg-subtle">Cancelled.</span>}
        </div>
      )}
      {job && <PlanView p={p} job={job} outcome={outcome!} onAct={onAct} />}
    </div>
  );
}

function JobBadge({ job, outcome }: { job: Job; outcome: Outcome }) {
  const questions = job.ai?.questions?.length ?? 0;
  const steps = job.plan?.length ?? 0;
  const [label, tone] =
    outcome.jobState === "working" ? ["Making it", "badge-blue"]
    : outcome.jobState === "revising" ? ["Re-planning", "badge-blue"]
    : outcome.jobState === "approved" ? [job.status === "approved" ? "Scheduled" : "Done", "badge-green"]
    : outcome.jobState === "discarded" ? ["Discarded", "badge-neutral"]
    : outcome.jobState === "failed" ? ["Not made", "badge-rose"]
    : (job.ai?.problems?.length ?? 0) > 0 ? ["Not ready", "badge-rose"]
    : !steps && questions ? ["Needs your answer", "badge-amber"]
    : !steps ? ["Nothing to do", "badge-neutral"]
    : ["Ready to approve", "badge-brand"];
  return <span className={`badge ${tone} shrink-0`}>{label}</span>;
}

const STEP_ICON: Record<string, typeof CalendarClock> = { set_hours: Clock, set_dates: CalendarClock, set_menu_greeting: Volume2, route_number: PhoneForwarded };

/** Why Approve can't be pressed yet, in a sentence; "" when it can. */
function approveBlocker(steps: number, questions: number, problems: number): string {
  if (problems) return "Not ready to approve: the plan didn't pass the portal's checks. Say what to change above.";
  if (!steps && questions) return "Nothing to approve yet: answer the questions above and update the plan.";
  if (!steps) return "Nothing to approve yet: no steps were planned. Say what to change above.";
  return "";
}

function PlanView({ p, job, outcome, onAct }: { p: Proposal; job: Job; outcome: Outcome; onAct: OnAct }) {
  const [reply, setReply] = useState("");
  const [editing, setEditing] = useState(false);
  const [openWhy, setOpenWhy] = useState<number | null>(null);
  const problems = job.ai?.problems ?? [];
  const questions = job.ai?.questions ?? [];
  const cannot = job.ai?.cannot_do ?? [];
  const steps = job.plan ?? [];
  const actions = (job.steps ?? []) as Array<{ action?: string }>;
  const ref = { customer_id: job.account_id, job_id: job.id };
  const blocker = approveBlocker(steps.length, questions.length, problems.length);
  const pending = !outcome.jobState || outcome.jobState === "revising";
  const revising = outcome.jobState === "revising";
  const showEditor = pending && (editing || questions.length > 0 || steps.length === 0);
  return (
    <div className="divide-y divide-line-soft text-[12.5px]">
      <div className="px-3.5 py-3 space-y-1.5">
        {job.title && <p className="text-[14px] font-semibold text-fg leading-snug">{job.title}</p>}
        {job.ai?.understood && <p className="text-[12.5px] leading-relaxed text-fg-muted">{job.ai.understood}</p>}
      </div>

      {steps.length > 0 && (
        <div className="grid grid-cols-2">
          <div className="px-3.5 py-2.5 border-r border-line-soft">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Starts</p>
            <p className="mt-0.5 text-[12.5px] font-medium text-fg">{job.start_at ? when(job.start_at) : "When approved"}</p>
          </div>
          <div className="px-3.5 py-2.5">
            <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Put back</p>
            <p className="mt-0.5 text-[12.5px] font-medium text-fg">{job.revert_by ? when(job.revert_by) : "Permanent change"}</p>
          </div>
        </div>
      )}

      {steps.length > 0 && (
        <div className="px-3.5 py-3">
          <p className="field-label">What will change</p>
          <ol className="space-y-1.5">
            {steps.map((x, i) => {
              const Icon = STEP_ICON[actions[i]?.action ?? ""] ?? PencilLine;
              const why = (x as { why?: string }).why;
              return (
                <li key={i} className="flex gap-2.5 rounded-lg border border-line px-2.5 py-2">
                  <span className="grid place-items-center w-6 h-6 rounded-md bg-surface-3 text-fg-muted shrink-0"><Icon className="w-3.5 h-3.5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] leading-snug text-fg">{x.what}</p>
                    {why && (
                      openWhy === i
                        ? <p className="mt-1 text-[11.5px] leading-snug text-fg-subtle">{why}</p>
                        : <button type="button" className="mt-0.5 text-[11.5px] text-fg-subtle hover:text-fg" onClick={() => setOpenWhy(i)}>Why?</button>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      {(job.ai?.diagram_before?.length || job.ai?.diagram_during?.length || job.flow_before || job.flow_after) ? (
        <div className="px-3.5 py-3">
          <CallFlow
            before={flowPaths(job.ai?.diagram_before)}
            during={flowPaths(job.ai?.diagram_during)}
            beforeText={job.flow_before}
            duringText={job.flow_after}
            permanent={!job.revert_by}
          />
        </div>
      ) : null}

      {(questions.length > 0 || cannot.length > 0 || problems.length > 0) && (
        <div className="px-3.5 py-3 space-y-2">
          {questions.length > 0 && <Notice tone="blue" title="Needs your answer" items={questions} />}
          {cannot.length > 0 && <Notice tone="amber" title="Not done by the assistant" items={cannot} />}
          {problems.length > 0 && <Notice tone="rose" title="Didn't pass the checks" items={problems} />}
        </div>
      )}

      {showEditor && (
        <div className="px-3.5 py-3 space-y-2">
          <label className="block">
            <span className="field-label">{questions.length ? "Your answer" : "What should change?"}</span>
            <textarea
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              rows={2}
              maxLength={3000}
              disabled={revising}
              placeholder={questions.length ? "e.g. Yes, closed all day Dec 25. Keep the current voice." : "e.g. Start at 5 PM instead."}
              className="input min-h-[56px] py-1.5 text-[13px] resize-y"
            />
          </label>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] text-fg-subtle">{revising ? "Re-planning with your answer: about a minute." : "The assistant plans again. Nothing changes until you approve."}</span>
            <button
              className="btn btn-secondary btn-sm shrink-0"
              disabled={revising || !reply.trim()}
              onClick={async () => { if (await onAct(p, "phone_revise", { ...ref, answer: reply })) { setReply(""); setEditing(false); } }}
            >
              {revising ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <PencilLine className="w-3.5 h-3.5" />} {revising ? "Updating" : "Update plan"}
            </button>
          </div>
        </div>
      )}

      <div className="bg-surface-2 px-3.5 py-2.5 space-y-1.5">
        {pending && blocker && <p className="text-[12px] text-fg-muted">{blocker}</p>}
        {outcome.jobMessage && pending && <p className="text-[12px] text-ink-rose">{outcome.jobMessage}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {pending && (
            <>
              <button className="btn btn-primary btn-sm" disabled={Boolean(blocker) || revising} onClick={() => onAct(p, "phone_approve", ref)}><Check className="w-3.5 h-3.5" />{job.start_at ? "Approve" : "Approve and make it"}</button>
              {!showEditor && <button className="btn btn-secondary btn-sm" disabled={revising} onClick={() => setEditing(true)}><PencilLine className="w-3.5 h-3.5" />Edit plan</button>}
              <button className="btn btn-ghost btn-sm" disabled={revising} onClick={() => onAct(p, "phone_discard", ref)}>Discard</button>
            </>
          )}
          {outcome.jobState === "working" && <span className="flex items-center gap-2 text-[12.5px] text-fg-muted"><Loader2 className="w-3.5 h-3.5 animate-spin" />Making the change, then checking it 3 times. About a minute.</span>}
          {outcome.jobState === "approved" && <span className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink-green"><CheckCircle2 className="w-4 h-4" />{outcome.jobMessage}</span>}
          {outcome.jobState === "discarded" && <span className="text-[12.5px] text-fg-subtle">{outcome.jobMessage}</span>}
          {outcome.jobState === "failed" && <span className="text-[12.5px] text-ink-rose">{outcome.jobMessage}</span>}
        </div>
      </div>
    </div>
  );
}

function Notice({ tone, title, items }: { tone: "blue" | "amber" | "rose"; title: string; items: string[] }) {
  const cls = { blue: "bg-tint-blue text-ink-blue", amber: "bg-tint-amber text-ink-amber", rose: "bg-tint-rose text-ink-rose" }[tone];
  return (
    <div className={`rounded-lg px-3 py-2 ${cls}`}>
      <p className="font-semibold mb-0.5">{title}</p>
      <ul className="list-disc pl-4 space-y-0.5">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>
    </div>
  );
}

/** A reply: the short answer, with anything after a "---" line folded behind "Show details". */
function Reply({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [summary, ...rest] = text.split(/\n\s*---+\s*\n/);
  const details = rest.join("\n\n").trim();
  return (
    <div>
      <Rich text={summary.trim()} />
      {details && (
        <>
          <button type="button" className="mt-1.5 flex items-center gap-1 text-[12.5px] font-medium text-brand-strong hover:underline" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? "rotate-180" : ""}`} />{open ? "Hide details" : "Show details"}
          </button>
          {open && <div className="mt-2 border-l-2 border-line pl-3"><Rich text={details} small /></div>}
        </>
      )}
    </div>
  );
}

/** The assistant's words: paragraphs, "- " lists and **bold**, nothing else. */
function Rich({ text, small = false }: { text: string; small?: boolean }) {
  const inline = (line: string) => line.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i} className="font-semibold">{part.slice(2, -2)}</strong> : part,
  );
  const blocks: Array<{ list: boolean; lines: string[] }> = [];
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    if (!line.trim()) { blocks.push({ list: false, lines: [] }); continue; }
    const item = /^\s*[-*•]\s+/.test(line);
    const last = blocks[blocks.length - 1];
    if (last && last.list === item && last.lines.length) last.lines.push(item ? line.replace(/^\s*[-*•]\s+/, "") : line);
    else blocks.push({ list: item, lines: [item ? line.replace(/^\s*[-*•]\s+/, "") : line] });
  }
  return (
    <div className={`space-y-2 leading-relaxed ${small ? "text-[13px] text-fg-muted" : "text-[14px] text-fg"}`}>
      {blocks.filter((b) => b.lines.length).map((b, i) => b.list ? (
        <ul key={i} className="list-disc pl-5 space-y-1 marker:text-fg-faint">{b.lines.map((l, j) => <li key={j}>{inline(l)}</li>)}</ul>
      ) : (
        <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{inline(l)}</span>)}</p>
      ))}
    </div>
  );
}
