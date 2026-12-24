"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowUp, Check, Loader2, Mic, RotateCcw, Sparkles, Square, X } from "lucide-react";

/**
 * The assistant: one chat, typed or spoken, from the top bar of every page
 * (and the ERP's, through its own proxy at `endpoint`). It looks things up
 * by itself; anything that changes something comes back as a card with
 * "Do it" (lib/ai/assistant.ts, lib/ai/act.ts). Voice is the browser's own
 * speech recognition, so there's nothing to set up; browsers without it
 * just don't show the microphone.
 */

interface Proposal { id: string; kind: string; title: string; lines: string[]; input: Record<string, unknown> }
interface Job {
  id: number; status: string; title?: string; account_id: string; account_name?: string;
  flow_before?: string; flow_after?: string; plan?: Array<{ what?: string }>; steps?: unknown[];
  ai?: { understood?: string; cannot_do?: string[]; questions?: string[]; problems?: string[] };
  start_at?: string | null; revert_by?: string | null;
}
interface Outcome { state: "working" | "done" | "failed" | "cancelled"; message?: string; job?: Job; jobState?: "working" | "approved" | "discarded" | "failed"; jobMessage?: string }
interface Msg { id: string; role: "user" | "assistant"; text: string; proposals?: Proposal[]; error?: boolean }

const STORE = "assistant.chat";
const uid = () => Math.random().toString(36).slice(2, 10);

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

export default function Assistant({ endpoint = "/api/ai" }: { endpoint?: string }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<{ enabled: boolean; staff: boolean; name: string; reason?: string } | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>(() => {
    if (typeof window === "undefined") return [];
    try { return JSON.parse(sessionStorage.getItem(STORE) ?? "[]") as Msg[]; } catch { return []; }
  });
  const [outcomes, setOutcomes] = useState<Record<string, Outcome>>({});
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const recog = useRef<Recognition | null>(null);
  const heard = useRef("");
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const [voice] = useState(() => Boolean(speechApi()));

  useEffect(() => { try { sessionStorage.setItem(STORE, JSON.stringify(msgs.slice(-40))); } catch { /* full */ } }, [msgs]);
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" }); }, [msgs, outcomes, busy]);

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

  /** What the model sees of the conversation: words, plus what happened to each card. */
  function history(list: Msg[]) {
    return list.map((m) => {
      let content = m.text;
      for (const p of m.proposals ?? []) {
        const o = outcomes[p.id];
        content += `\n[Proposed: ${p.title}${o ? ` (${o.state}${o.message ? `: ${o.message}` : ""}${o.jobMessage ? `; ${o.jobMessage}` : ""})` : " (not yet confirmed)"}]`;
      }
      return { role: m.role, content };
    });
  }

  async function send(text: string) {
    const t = text.trim();
    if (!t || busy) return;
    const mine: Msg = { id: uid(), role: "user", text: t };
    const next = [...msgs, mine];
    setMsgs(next);
    setDraft("");
    setBusy(true);
    try {
      const res = await fetch(endpoint + "/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ turns: history(next) }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
      setMsgs((m) => [...m, { id: uid(), role: "assistant", text: data.reply || "", proposals: data.proposals ?? [] }]);
    } catch (e) {
      setMsgs((m) => [...m, { id: uid(), role: "assistant", text: e instanceof Error ? e.message : "Something went wrong.", error: true }]);
    } finally {
      setBusy(false);
    }
  }

  async function act(p: Proposal, kind = p.kind, input = p.input) {
    if (kind === "cancel") { setOutcomes((o) => ({ ...o, [p.id]: { state: "cancelled" } })); return; }
    const phoneStep = kind === "phone_approve" || kind === "phone_discard";
    setOutcomes((o) => ({ ...o, [p.id]: phoneStep ? { ...o[p.id], jobState: "working" } : { state: "working" } }));
    try {
      const res = await fetch(endpoint + "/act", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, input }) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "That didn't work.");
      setOutcomes((o) => {
        if (kind === "phone_discard") return { ...o, [p.id]: { ...o[p.id], jobState: "discarded", jobMessage: data.message } };
        if (kind === "phone_approve") return { ...o, [p.id]: { ...o[p.id], job: data.job ?? o[p.id]?.job, jobState: data.ok ? "approved" : "failed", jobMessage: data.message } };
        return { ...o, [p.id]: { state: data.ok ? "done" : "failed", message: data.message, job: data.job } };
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : "That didn't work.";
      setOutcomes((o) => ({ ...o, [p.id]: phoneStep ? { ...o[p.id], jobState: "failed", jobMessage: message } : { state: "failed", message } }));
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

  function clear() {
    setMsgs([]);
    setOutcomes({});
    try { sessionStorage.removeItem(STORE); } catch { /* ignore */ }
  }

  const examples = [
    "What's on my calendar today?",
    "Who called me today?",
    "Remind me to call back The Wharf tomorrow at 10",
    "Text John that I'm running 10 minutes late",
    ...(info?.staff ? ["Close Hammerhead's phones on Christmas Day"] : []),
  ];

  const panel = (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-label="Assistant">
      <div className="absolute inset-0 bg-black/20 backdrop-blur-[1px]" onClick={() => setOpen(false)} />
      <section className="relative flex h-full w-full sm:w-[440px] flex-col border-l border-line bg-surface shadow-2xl">
        <header className="flex items-center gap-2 border-b border-line px-4 h-14 shrink-0">
          <span className="grid place-items-center w-8 h-8 rounded-full bg-brand-tint text-brand-strong"><Sparkles className="w-4 h-4" /></span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-[15px] font-bold text-fg leading-tight">Assistant</h2>
            <p className="text-[11.5px] text-fg-muted leading-tight">Type or speak. Nothing changes until you press Do it.</p>
          </div>
          {msgs.length > 0 && (
            <button className="btn btn-ghost btn-icon" onClick={clear} data-tip="New conversation" aria-label="New conversation"><RotateCcw className="w-4 h-4" /></button>
          )}
          <button className="btn btn-ghost btn-icon" onClick={() => setOpen(false)} data-tip="Close (Esc)" aria-label="Close"><X className="w-4 h-4" /></button>
        </header>

        <div ref={scroller} className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {info && !info.enabled && (
            <div className="rounded-xl border border-line bg-surface-2 p-3 text-[13px] text-fg-muted">{info.reason || "AI features aren't switched on yet. An administrator needs to turn them on before the assistant can answer."}</div>
          )}
          {msgs.length === 0 && (
            <div className="pt-6">
              <p className="font-display text-[20px] font-bold text-fg">Hi{info?.name ? ` ${info.name.split(" ")[0]}` : ""}, what can I do?</p>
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
                <div className="space-y-2.5">
                  {m.text && (m.error ? <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-ink-rose">{m.text}</p> : <Rich text={m.text} />)}
                  {(m.proposals ?? []).map((p) => <ProposalCard key={p.id} p={p} outcome={outcomes[p.id]} onAct={act} />)}
                </div>
              )}
            </div>
          ))}
          {busy && (
            <div className="flex items-center gap-2 text-[13px] text-fg-muted"><Loader2 className="w-4 h-4 animate-spin" /> Working on it…</div>
          )}
        </div>

        <form
          className="border-t border-line p-3 shrink-0"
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

function ProposalCard({ p, outcome, onAct }: { p: Proposal; outcome?: Outcome; onAct: (p: Proposal, kind?: string, input?: Record<string, unknown>) => void }) {
  const state = outcome?.state;
  const job = outcome?.job;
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
            <button className="btn btn-primary btn-sm" onClick={() => onAct(p)}>{p.kind === "phone_change" ? "Make a plan" : "Do it"}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => onAct({ ...p }, "cancel")}>Cancel</button>
          </>
        )}
        {state === "working" && (
          <span className="flex items-center gap-2 text-[12.5px] text-fg-muted"><Loader2 className="w-3.5 h-3.5 animate-spin" />{p.kind === "phone_change" ? "Studying their phone system and planning. This takes a minute or two." : "Doing it…"}</span>
        )}
        {state === "done" && <span className="flex items-center gap-1.5 text-[12.5px] text-ink-green"><Check className="w-3.5 h-3.5" />{outcome?.message}</span>}
        {state === "failed" && <span className="text-[12.5px] text-ink-rose">{outcome?.message}</span>}
        {state === "cancelled" && <span className="text-[12.5px] text-fg-subtle">Cancelled.</span>}
      </div>
      {job && <PlanView p={p} job={job} outcome={outcome!} onAct={onAct} />}
    </div>
  );
}

function PlanView({ p, job, outcome, onAct }: { p: Proposal; job: Job; outcome: Outcome; onAct: (p: Proposal, kind?: string, input?: Record<string, unknown>) => void }) {
  const problems = job.ai?.problems ?? [];
  const steps = job.plan ?? [];
  const ref = { customer_id: job.account_id, job_id: job.id };
  const blocked = problems.length > 0 || steps.length === 0;
  return (
    <div className="border-t border-line px-3.5 py-3 space-y-2.5 text-[12.5px]">
      {job.ai?.understood && <p className="text-fg">{job.ai.understood}</p>}
      {(job.flow_before || job.flow_after) && (
        <div className="grid gap-2">
          {job.flow_before && <div><p className="field-label">Calls go now</p><p className="text-fg-muted whitespace-pre-wrap">{job.flow_before}</p></div>}
          {job.flow_after && <div><p className="field-label">During the change</p><p className="text-fg-muted whitespace-pre-wrap">{job.flow_after}</p></div>}
        </div>
      )}
      {steps.length > 0 && (
        <div>
          <p className="field-label">Steps</p>
          <ol className="list-decimal pl-4 space-y-0.5 text-fg">{steps.map((x, i) => <li key={i}>{x.what}</li>)}</ol>
        </div>
      )}
      {(job.start_at || job.revert_by) && (
        <p className="text-fg-muted">{job.start_at ? `Starts ${when(job.start_at)}. ` : "Starts when approved. "}{job.revert_by ? `Put back automatically ${when(job.revert_by)}.` : "Not put back automatically."}</p>
      )}
      {[...(job.ai?.questions ?? []), ...(job.ai?.cannot_do ?? [])].length > 0 && (
        <ul className="rounded-lg bg-tint-amber text-ink-amber px-3 py-2 space-y-0.5">{[...(job.ai?.questions ?? []), ...(job.ai?.cannot_do ?? [])].map((x, i) => <li key={i}>{x}</li>)}</ul>
      )}
      {problems.length > 0 && <ul className="rounded-lg bg-tint-rose text-ink-rose px-3 py-2 space-y-0.5">{problems.map((x, i) => <li key={i}>{x}</li>)}</ul>}
      <div className="flex items-center gap-2 pt-0.5">
        {!outcome.jobState && (
          <>
            <button className="btn btn-primary btn-sm" disabled={blocked} onClick={() => onAct(p, "phone_approve", ref)}>{job.start_at ? "Approve" : "Approve and make it"}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => onAct(p, "phone_discard", ref)}>Discard</button>
          </>
        )}
        {outcome.jobState === "working" && <span className="flex items-center gap-2 text-fg-muted"><Loader2 className="w-3.5 h-3.5 animate-spin" />Making the change and checking it 3 times…</span>}
        {outcome.jobState === "approved" && <span className="flex items-center gap-1.5 text-ink-green"><Check className="w-3.5 h-3.5" />{outcome.jobMessage}</span>}
        {outcome.jobState === "discarded" && <span className="text-fg-subtle">{outcome.jobMessage}</span>}
        {outcome.jobState === "failed" && <span className="text-ink-rose">{outcome.jobMessage}</span>}
      </div>
    </div>
  );
}

/** The assistant's replies: paragraphs, "- " lists and **bold**, nothing else. */
function Rich({ text }: { text: string }) {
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
    <div className="space-y-2 text-[14px] leading-relaxed text-fg">
      {blocks.filter((b) => b.lines.length).map((b, i) => b.list ? (
        <ul key={i} className="list-disc pl-5 space-y-1 marker:text-fg-faint">{b.lines.map((l, j) => <li key={j}>{inline(l)}</li>)}</ul>
      ) : (
        <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{inline(l)}</span>)}</p>
      ))}
    </div>
  );
}
