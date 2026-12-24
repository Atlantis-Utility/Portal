"use client";

import { useState } from "react";
import { Sparkles, RefreshCw, ChevronDown, CheckCircle2, XCircle, Clock, Undo2, Send, AlertTriangle, PencilLine } from "lucide-react";
import CallFlow from "@/components/pbx/CallFlow";
import { flowPaths } from "@/lib/pbx/flow";
import { pbxSend, usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { SectionTitle, ListSkeleton, EmptyState } from "@/components/pbx/ui";
import { useConfirm } from "@/lib/confirm";
import { useToast } from "@/lib/toast";

/**
 * The phone-system assistant: describe a change, get a plan from a read-only
 * study of this phone system, approve it, and the portal makes it, checks it
 * three times and puts it back on the date the plan gives.
 */

interface Round { round: number; at: string; ok: boolean; unexpected?: string[][]; missing?: string[]; checks?: Array<{ change: number; restored: boolean | null }> }
interface Verification { kind?: string; at: string; ok: boolean; error?: string; done?: string[]; undone?: string[]; put_back?: string[]; rounds?: Round[] }
interface Job {
  id: number;
  title: string;
  request: string;
  replies?: string[];
  requested_by: string;
  approved_by: string;
  status: "planned" | "tested" | "approved" | "running" | "done" | "reverted" | "failed" | "discarded";
  flow_before: string;
  flow_after: string;
  plan: Array<{ step: number; what: string; why?: string }>;
  ai: { understood?: string; cannot_do?: string[]; questions?: string[]; problems?: string[]; diagram_before?: unknown[]; diagram_during?: unknown[] };
  verification: Verification[];
  start_at: string | null;
  revert_by: string | null;
  reverted_at: string | null;
  change_ids: number[];
  created_at: string;
}

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

const STATUS: Record<Job["status"], { label: string; badge: string }> = {
  planned: { label: "Waiting for approval", badge: "badge-amber" },
  tested: { label: "Tested", badge: "badge-blue" },
  approved: { label: "Scheduled", badge: "badge-blue" },
  running: { label: "Being made", badge: "badge-blue" },
  done: { label: "In place", badge: "badge-green" },
  reverted: { label: "Put back", badge: "badge-neutral" },
  failed: { label: "Failed", badge: "badge-rose" },
  discarded: { label: "Discarded", badge: "badge-neutral" },
};

const EXAMPLES = [
  "Closed Dec 24 to Jan 1 for the holidays, reopening Jan 2 at 8 AM. Play a holiday message; callers can press 0 for voicemail.",
  "Close early this Friday at 2 PM for the staff party, normal hours from Monday.",
  "Send the main number straight to the closed menu until further notice.",
];

/** Why Approve can't be pressed yet, in a sentence; "" when it can. */
function approveBlocker(plan: unknown[], questions: string[], problems: string[]): string {
  if (problems.length) return "Fix what didn't pass the checks below first: tell the assistant what to change.";
  if (!plan.length && questions.length) return "Nothing to approve yet: answer the questions above and update the plan.";
  if (!plan.length) return "Nothing to approve yet: the assistant couldn't plan any steps. Tell it what to change below.";
  return "";
}

function ReviseBox({ busy, onRevise, hasQuestions }: { busy: boolean; onRevise: (text: string) => Promise<boolean>; hasQuestions: boolean }) {
  const [text, setText] = useState("");
  return (
    <div className="rounded-[12px] border border-line p-3 space-y-2">
      <label className="block">
        <span className="field-label">{hasQuestions ? "Answer the questions or change the plan" : "Change the plan"}</span>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={2}
          maxLength={3000}
          placeholder={hasQuestions ? "e.g. Yes, closed Dec 25 all day. Use the same voice as now." : "e.g. Start at 5 PM instead, and say we're back on the 5th."}
          className="input min-h-[64px] py-2 resize-y"
          disabled={busy}
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-fg-subtle">{busy ? "Studying the phone system again and re-planning: about a minute." : "The assistant plans again with your answer. Nothing changes until you approve."}</p>
        <button type="button" className="btn btn-secondary btn-sm" disabled={busy || !text.trim()} onClick={async () => { if (await onRevise(text)) setText(""); }}>
          {busy ? <RefreshCw className="animate-spin" /> : <PencilLine />} {busy ? "Updating" : "Update plan"}
        </button>
      </div>
    </div>
  );
}

function JobCard({ job, onAction, onRevise, busy, open, onToggle }: { job: Job; onAction: (job: Job, action: "approve" | "discard" | "revert") => void; onRevise: (job: Job, text: string) => Promise<boolean>; busy: string; open: boolean; onToggle: () => void }) {
  const st = STATUS[job.status];
  const problems = job.ai.problems ?? [];
  const questions = job.ai.questions ?? [];
  const cannot = job.ai.cannot_do ?? [];
  const blocker = approveBlocker(job.plan, questions, problems);
  const canApprove = job.status === "planned" && !blocker;
  const last = job.verification.at(-1);
  return (
    <li className="card overflow-hidden">
      <button type="button" onClick={onToggle} className="w-full flex items-start gap-3 px-4 py-3.5 text-left hover:bg-surface-2 transition-colors">
        <span className={`mt-0.5 w-8 h-8 rounded-full grid place-items-center shrink-0 ${job.status === "failed" ? "bg-tint-rose text-ink-rose" : job.status === "done" ? "bg-tint-green text-ink-green" : "bg-brand-tint text-brand-strong"}`}>
          {job.status === "failed" ? <XCircle className="w-4 h-4" /> : job.status === "done" || job.status === "reverted" ? <CheckCircle2 className="w-4 h-4" /> : job.status === "approved" ? <Clock className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
        </span>
        <span className="flex-1 min-w-0">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-fg">{job.title}</span>
            <span className={`badge ${st.badge}`}>{st.label}</span>
          </span>
          <span className="block text-xs text-fg-subtle mt-0.5">
            Asked by {job.requested_by || "staff"} · {when(job.created_at)}
            {job.start_at && job.status !== "reverted" ? ` · starts ${when(job.start_at)}` : ""}
            {job.revert_by && !job.reverted_at ? ` · put back ${when(job.revert_by)}` : ""}
            {job.reverted_at ? ` · put back ${when(job.reverted_at)}` : ""}
          </span>
        </span>
        <ChevronDown className={`w-4 h-4 text-fg-subtle shrink-0 mt-1 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-4 border-t border-line pt-4">
          <div>
            <p className="field-label">Request</p>
            <p className="border-l-2 border-line pl-3 text-[13px] text-fg-muted whitespace-pre-line">{job.request}</p>
            {(job.replies ?? []).map((x, i) => <p key={i} className="text-[13px] text-fg whitespace-pre-line mt-1"><span className="text-fg-subtle">Then: </span>{x}</p>)}
            {job.ai.understood && <p className="text-[13px] text-fg-muted mt-1.5">Understood as: {job.ai.understood}</p>}
          </div>

          {job.status === "planned" || job.plan.length > 0 ? (
            <div className="grid grid-cols-2 sm:max-w-md rounded-xl border border-line overflow-hidden">
              <div className="px-3.5 py-2.5 border-r border-line">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Starts</p>
                <p className="mt-0.5 text-[13px] font-medium text-fg">{job.start_at ? when(job.start_at) : "When approved"}</p>
              </div>
              <div className="px-3.5 py-2.5">
                <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">Put back</p>
                <p className="mt-0.5 text-[13px] font-medium text-fg">{job.revert_by ? when(job.revert_by) : "Permanent change"}</p>
              </div>
            </div>
          ) : null}

          <CallFlow
            before={flowPaths(job.ai.diagram_before)}
            during={flowPaths(job.ai.diagram_during)}
            beforeText={job.flow_before}
            duringText={job.flow_after}
            permanent={!job.revert_by}
          />

          {job.plan.length > 0 && (
            <div>
              <p className="field-label">What will change</p>
              <ol className="space-y-2">
                {job.plan.map((p) => (
                  <li key={p.step} className="flex gap-3">
                    <span className="w-6 h-6 rounded-full bg-surface-3 text-fg-muted text-xs font-semibold grid place-items-center shrink-0">{p.step}</span>
                    <span className="text-[13px]">
                      <span className="text-fg">{p.what}</span>
                      {p.why && <span className="block text-fg-subtle">{p.why}</span>}
                    </span>
                  </li>
                ))}
              </ol>
              {job.revert_by && <p className="text-[12.5px] text-fg-subtle mt-2">Put back automatically, then checked 3 times. You and Baljinder get an email either way.</p>}
            </div>
          )}

          {(questions.length > 0 || cannot.length > 0 || problems.length > 0) && (
            <div className="space-y-2">
              {questions.length > 0 && (
                <div className="rounded-[12px] px-4 py-3 bg-tint-blue text-ink-blue text-[13px]">
                  <p className="font-semibold mb-1">Needs an answer first</p>
                  <ul className="list-disc pl-4 space-y-0.5">{questions.map((q) => <li key={q}>{q}</li>)}</ul>
                </div>
              )}
              {cannot.length > 0 && (
                <div className="rounded-[12px] px-4 py-3 bg-tint-amber text-ink-amber text-[13px]">
                  <p className="font-semibold mb-1">Not done by the assistant</p>
                  <ul className="list-disc pl-4 space-y-0.5">{cannot.map((q) => <li key={q}>{q}</li>)}</ul>
                </div>
              )}
              {problems.length > 0 && (
                <div className="rounded-[12px] px-4 py-3 bg-tint-rose text-ink-rose text-[13px]">
                  <p className="font-semibold mb-1">The plan didn&apos;t pass the portal&apos;s checks</p>
                  <ul className="list-disc pl-4 space-y-0.5">{problems.map((q) => <li key={q}>{q}</li>)}</ul>
                </div>
              )}
            </div>
          )}

          {job.verification.length > 0 && (
            <div>
              <p className="field-label">Checks</p>
              <ul className="space-y-2">
                {job.verification.map((v, i) => (
                  <li key={i} className="rounded-[12px] border border-line px-3 py-2.5 text-[13px]">
                    <p className="flex items-center gap-2 text-fg">
                      {v.ok ? <CheckCircle2 className="w-4 h-4 text-ink-green" /> : <XCircle className="w-4 h-4 text-ink-rose" />}
                      <span className="capitalize">{v.kind ?? "Verification"}</span>
                      <span className="text-fg-subtle">· {when(v.at)}</span>
                    </p>
                    {v.error && <p className="text-ink-rose mt-1">{v.error}</p>}
                    {(v.rounds ?? []).length > 0 && (
                      <p className="text-fg-muted mt-1">{(v.rounds ?? []).map((r) => `Check ${r.round}: ${r.ok ? "as expected" : "not as expected"}`).join(" · ")}</p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {job.status === "planned" && <ReviseBox busy={busy === `revise:${job.id}`} hasQuestions={questions.length > 0} onRevise={(t) => onRevise(job, t)} />}

          {job.status === "planned" && blocker && <p className="text-[13px] text-fg-muted">{blocker}</p>}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {job.status === "planned" && (
              <>
                <button type="button" className="btn btn-primary" disabled={!canApprove || Boolean(busy)} onClick={() => onAction(job, "approve")}>
                  {busy === `approve:${job.id}` ? <RefreshCw className="animate-spin" /> : <CheckCircle2 />}
                  {job.start_at ? "Approve" : "Approve and make it"}
                </button>
                <button type="button" className="btn btn-ghost" disabled={Boolean(busy)} onClick={() => onAction(job, "discard")}>Discard</button>
              </>
            )}
            {job.status === "approved" && <button type="button" className="btn btn-secondary" disabled={Boolean(busy)} onClick={() => onAction(job, "discard")}>Cancel</button>}
            {job.status === "done" && !job.reverted_at && (
              <button type="button" className="btn btn-secondary" disabled={Boolean(busy) || job.change_ids.length === 0} onClick={() => onAction(job, "revert")}>
                {busy === `revert:${job.id}` ? <RefreshCw className="animate-spin" /> : <Undo2 />} Put back now
              </button>
            )}
            {last && !last.ok && job.status === "failed" && <span className="text-[13px] text-fg-muted">See Phone system → Change log for what was undone.</span>}
          </div>
        </div>
      )}
    </li>
  );
}

export default function PbxAssistantPage() {
  const { data, error, reload } = usePbxData<{ jobs: Job[]; missing: boolean; ai: boolean }>("/api/pbx/assistant");
  const { query } = usePbx();
  const confirm = useConfirm();
  const toast = useToast();
  const [request, setRequest] = useState("");
  const [planning, setPlanning] = useState(false);
  const [busy, setBusy] = useState("");
  const [open, setOpen] = useState<number | null>(null);

  async function plan() {
    if (!request.trim()) return;
    setPlanning(true);
    try {
      const r = await pbxSend<{ id: number }>(query, "/api/pbx/assistant", "POST", { request });
      setRequest("");
      setOpen(r.id);
      reload();
    } catch (e) { toast.error((e as Error).message); }
    setPlanning(false);
  }

  async function act(job: Job, action: "approve" | "discard" | "revert") {
    const text = {
      approve: { title: job.start_at && Date.parse(job.start_at) > Date.now() ? "Approve and schedule this change?" : "Make this change now?", description: `This changes the live phone system for the customer. It's checked 3 times afterwards; if anything isn't as planned, everything is put back straight away.${job.revert_by ? ` It's put back automatically ${when(job.revert_by)}.` : ""}`, confirmLabel: "Approve", variant: "warning" as const },
      discard: { title: "Discard this plan?", description: "Nothing on the phone system changes.", confirmLabel: "Discard", variant: "danger" as const },
      revert: { title: "Put this back now?", description: "Every change this job made is undone, newest first, and checked 3 times. You and Baljinder get an email with the result.", confirmLabel: "Put back", variant: "warning" as const },
    }[action];
    if (!(await confirm(text))) return;
    setBusy(`${action}:${job.id}`);
    try {
      const r = await pbxSend<{ ok?: boolean; message?: string }>(query, `/api/pbx/assistant/${job.id}`, "POST", { action });
      if (r.ok === false) toast.error(r.message || "It didn't go through.");
      else toast.success(r.message || (action === "discard" ? "Discarded." : "Done."));
      reload();
    } catch (e) { toast.error((e as Error).message); }
    setBusy("");
  }

  async function revise(job: Job, text: string): Promise<boolean> {
    setBusy(`revise:${job.id}`);
    try {
      const r = await pbxSend<{ id: number }>(query, `/api/pbx/assistant/${job.id}`, "POST", { action: "revise", answer: text });
      toast.success("Plan updated. Nothing has changed yet.");
      setOpen(r.id);
      reload();
      setBusy("");
      return true;
    } catch (e) { toast.error((e as Error).message); }
    setBusy("");
    return false;
  }

  const jobs = data?.jobs ?? [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <SectionTitle icon={Sparkles} title="Assistant" description="Describe a change in words. The assistant studies this phone system, plans it, and nothing changes until you approve." />
        <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
      </div>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}
      {data?.missing && (
        <p className="text-sm rounded-lg px-4 py-3 bg-tint-amber text-ink-amber">
          The assistant isn&apos;t set up yet: run <span className="font-mono">supabase/migration-pbx-assistant.sql</span> in Supabase.
        </p>
      )}
      {data && !data.ai && (
        <p className="flex items-start gap-2 text-sm rounded-lg px-4 py-3 bg-tint-amber text-ink-amber">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> AI features aren&apos;t switched on for the portal yet, so new plans can&apos;t be made. Existing jobs still run and are put back on time.
        </p>
      )}

      <section className="card p-4 space-y-3">
        <label className="block">
          <span className="field-label">What needs to change?</span>
          <textarea
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            rows={3}
            maxLength={4000}
            placeholder="e.g. Closed for the holidays from Dec 24, back Jan 4 at 7 AM. Play a Merry Christmas message; callers can press 0 for voicemail."
            className="input min-h-[84px] py-2 resize-y"
            disabled={planning}
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {EXAMPLES.map((x) => (
            <button key={x} type="button" className="badge badge-neutral hover:bg-surface-3 cursor-pointer text-left whitespace-normal" onClick={() => setRequest(x)} disabled={planning}>{x}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-fg-subtle">
            {planning ? "Studying the phone system and planning: this takes a minute or two." : "Studies numbers, hours, menus, everyone's forwarding, queues and recent calls first."}
          </p>
          <button type="button" className="btn btn-primary" onClick={plan} disabled={planning || !request.trim() || data?.ai === false || data?.missing}>
            {planning ? <RefreshCw className="animate-spin" /> : <Send />} {planning ? "Planning" : "Plan it"}
          </button>
        </div>
      </section>

      {!data && !error && <ListSkeleton />}
      {data && jobs.length === 0 && !data.missing && <EmptyState icon={Sparkles}>No changes planned for this phone system yet.</EmptyState>}
      <ul className="space-y-3">
        {jobs.map((j) => (
          <JobCard key={j.id} job={j} busy={busy} open={open === j.id} onToggle={() => setOpen(open === j.id ? null : j.id)} onAction={act} onRevise={revise} />
        ))}
      </ul>
    </div>
  );
}
