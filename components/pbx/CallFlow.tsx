"use client";

import { useState } from "react";
import {
  BellRing, CalendarClock, ChevronRight, Hash, ListTree, MessageSquareText, Phone, PhoneForwarded, PhoneOff, UserRound, Users, Voicemail,
  type LucideIcon,
} from "lucide-react";
import { changedLabels, type FlowKind, type FlowPath } from "@/lib/pbx/flow";

/**
 * A call flow drawn as paths of steps (lib/pbx/flow.ts): "Now" and "During
 * the change" side by side behind a switch, with whatever the change adds
 * picked out in brand colour. Falls back to the plain-words flows for jobs
 * planned before diagrams existed.
 */

const ICON: Record<FlowKind, LucideIcon> = {
  caller: UserRound, number: Phone, schedule: CalendarClock, menu: ListTree, key: Hash, queue: Users, ring: BellRing,
  extension: UserRound, voicemail: Voicemail, message: MessageSquareText, outside: PhoneForwarded, hangup: PhoneOff,
};

function Path({ path, changed }: { path: FlowPath; changed?: Set<string> }) {
  return (
    <div className="rounded-xl border border-line bg-surface px-3 py-2.5">
      {path.when && <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-fg-subtle">{path.when}</p>}
      <ol className="flex flex-wrap items-center gap-x-1 gap-y-1.5">
        {path.nodes.map((n, i) => {
          const Icon = ICON[n.kind];
          const isNew = changed?.has(n.label.toLowerCase());
          return (
            <li key={i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="w-3.5 h-3.5 text-fg-faint shrink-0" aria-hidden />}
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 ${isNew ? "border-brand/40 bg-brand-tint" : "border-line bg-surface-2"}`}
                title={n.detail || undefined}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${isNew ? "text-brand-strong" : "text-fg-muted"}`} aria-hidden />
                <span className="leading-tight">
                  <span className={`block text-[12px] font-medium ${isNew ? "text-brand-strong" : "text-fg"}`}>{n.label}</span>
                  {n.detail && <span className="block text-[10.5px] text-fg-subtle">{n.detail}</span>}
                </span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export default function CallFlow({
  before, during, beforeText, duringText, permanent,
}: { before: FlowPath[]; during: FlowPath[]; beforeText?: string; duringText?: string; permanent: boolean }) {
  const hasBefore = before.length > 0 || Boolean(beforeText);
  const hasDuring = during.length > 0 || Boolean(duringText);
  const [picked, setTab] = useState<"before" | "during">("during");
  // Only one side known (a plan still waiting on answers): show that side, no switch.
  const tab = hasBefore && hasDuring ? picked : hasDuring ? "during" : "before";
  const duringLabel = permanent ? "After the change" : "During the change";
  const paths = tab === "before" ? before : during;
  const text = tab === "before" ? beforeText : duringText;
  const changed = tab === "during" ? changedLabels(before, during) : undefined;
  if (!hasBefore && !hasDuring) return null;
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="field-label !mb-0">{hasBefore && hasDuring ? "Call flow" : tab === "before" ? "How calls go now" : `Call flow · ${duringLabel.toLowerCase()}`}</p>
        {hasBefore && hasDuring && <div className="segmented" role="tablist" aria-label="Call flow">
          {(["before", "during"] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className="segmented-item !h-7 !px-3 !text-[12px]">
              {t === "before" ? "Now" : duringLabel}
            </button>
          ))}
        </div>}
      </div>
      {paths.length ? (
        <div className="space-y-1.5">
          {paths.map((p, i) => <Path key={`${tab}-${i}`} path={p} changed={changed} />)}
          {tab === "during" && changed && changed.size > 0 && (
            <p className="flex items-center gap-1.5 text-[11px] text-fg-subtle"><span className="inline-block w-2.5 h-2.5 rounded-sm border border-brand/40 bg-brand-tint" /> New in this change</p>
          )}
        </div>
      ) : text ? (
        <p className="rounded-xl border border-line bg-surface-2 px-3 py-2.5 text-[12.5px] leading-relaxed text-fg-muted whitespace-pre-wrap">{text}</p>
      ) : null}
    </div>
  );
}
