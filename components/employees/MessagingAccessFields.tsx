"use client";

import { useEffect, useState } from "react";
import { MessageSquareText, Sparkles } from "lucide-react";
import Select from "@/components/ui/Select";
import { useConfirm } from "@/lib/confirm";
import { formatPhone } from "@/lib/utils";
import { AI_ABILITIES } from "@/lib/ai/abilities";
import type { MessagesMode, MessagesScope } from "@/lib/messages/scope";

/**
 * Edit Profile, administrators only: the account's texting numbers, how
 * much of Messages someone sees, which number is theirs, and what the AI
 * assistant may do for them.
 */

export interface TextingNumber { number: string; label: string; goesTo: string; dest: string }

const last10 = (n: string) => n.replace(/\D/g, "").slice(-10);

/** The account's texting numbers and the person's extension, loaded once per drawer. */
export function useTextingNumbers(email: string, enabled: boolean) {
  const [state, setState] = useState<{ extension: string | null; numbers: TextingNumber[]; error?: string } | null>(null);
  const key = email.trim().toLowerCase();
  useEffect(() => {
    if (!enabled || !key) return;
    let live = true;
    fetch(`/api/messages/numbers?email=${encodeURIComponent(key)}`, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => ({}));
        if (live) setState(r.ok ? { extension: b.extension ?? null, numbers: b.numbers ?? [] } : { extension: null, numbers: [], error: b.error ?? "Couldn't load the texting numbers" });
      })
      .catch(() => { if (live) setState({ extension: null, numbers: [], error: "Couldn't load the texting numbers" }); });
    return () => { live = false; };
  }, [key, enabled]);
  return [state, setState] as const;
}

const MODES: Array<{ key: MessagesMode; label: string; hint: string }> = [
  { key: "all", label: "All conversations", hint: "Every conversation on the account." },
  { key: "numbers", label: "Selected numbers", hint: "Only texts on the numbers ticked below, plus their own chats with colleagues." },
  { key: "internal", label: "Colleagues only", hint: "Only their own chats with colleagues' extensions. No customer texts." },
];

export function MessagesAccessField({ scope, onChange, numbers, disabled, isAdminRole }: {
  scope: MessagesScope;
  onChange: (s: MessagesScope) => void;
  numbers: TextingNumber[] | null;
  disabled: boolean;
  isAdminRole: boolean;
}) {
  if (isAdminRole) {
    return (
      <p className="text-xs text-fg-subtle px-3 py-2 border border-dashed border-line rounded-lg">
        Administrators see every conversation.
      </p>
    );
  }
  return (
    <div className="space-y-2">
      <div className="segmented flex-wrap" role="radiogroup" aria-label="Messages access">
        {MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            role="radio"
            aria-checked={scope.mode === m.key}
            data-active={scope.mode === m.key || undefined}
            disabled={disabled}
            onClick={() => onChange({ mode: m.key, numbers: m.key === "numbers" ? scope.numbers : [] })}
            className="segmented-item"
          >
            {m.label}
          </button>
        ))}
      </div>
      <p className="text-[11.5px] text-fg-subtle">{MODES.find((m) => m.key === scope.mode)?.hint} Conversations shared with them by name always show.</p>
      {scope.mode === "numbers" && (
        <div className="space-y-1.5">
          {numbers === null && <p className="text-xs text-fg-subtle">Loading numbers…</p>}
          {numbers?.length === 0 && <p className="text-xs text-fg-subtle">This account has no texting numbers.</p>}
          {numbers?.map((n) => {
            const on = scope.numbers.includes(last10(n.number));
            return (
              <label key={n.number} className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border transition-colors ${disabled ? "opacity-70 cursor-not-allowed" : "cursor-pointer hover:bg-surface-2"} ${on ? "border-brand/40 bg-brand-tint" : "border-line"}`}>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={disabled}
                  onChange={() => onChange({ mode: "numbers", numbers: on ? scope.numbers.filter((x) => x !== last10(n.number)) : [...scope.numbers, last10(n.number)] })}
                  className="w-3.5 h-3.5 accent-brand cursor-pointer"
                />
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-fg tabular-nums">{formatPhone(n.number)}{n.label ? <span className="font-normal text-fg-muted"> · {n.label}</span> : null}</span>
                  {n.goesTo && <span className="block text-[11px] text-fg-subtle">Texts go to {n.goesTo}</span>}
                </span>
              </label>
            );
          })}
          {scope.numbers.length === 0 && numbers && numbers.length > 0 && (
            <p className="text-[11.5px] text-ink-amber">Tick at least one number, or they’ll only see chats with colleagues.</p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Their own texting number: picking one routes its texts to their
 * extension in the phone system (saved at once, after a confirmation,
 * logged and undoable).
 */
export function TextingNumberField({ email, data, onAssigned, onDone }: {
  email: string;
  data: { extension: string | null; numbers: TextingNumber[]; error?: string } | null;
  onAssigned: (number: string, extension: string) => void;
  onDone: (message: string, ok: boolean) => void;
}) {
  const confirm = useConfirm();
  const [saving, setSaving] = useState(false);
  const ext = data?.extension ?? null;
  const mine = (data?.numbers ?? []).filter((n) => ext && n.dest === ext);

  async function assign(number: string) {
    const n = data?.numbers.find((x) => x.number === number);
    if (!n || !ext) return;
    const ok = await confirm({
      title: `Send texts to ${formatPhone(n.number)} to them?`,
      description: `Texts to ${formatPhone(n.number)}${n.label ? ` (${n.label})` : ""} will go to extension ${ext}${n.goesTo ? ` instead of ${n.goesTo}` : ""}, on their desk phone and mobile app too. This changes the phone system and can be undone from the change log.`,
      confirmLabel: "Change it",
      variant: "warning",
    });
    if (!ok) return;
    setSaving(true);
    try {
      const res = await fetch("/api/messages/numbers", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, number }) });
      const b = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(b.error ?? "Couldn't change the number");
      onAssigned(number, ext);
      onDone(`Texts to ${formatPhone(number)} now go to extension ${ext}.`, true);
    } catch (e) {
      onDone(e instanceof Error ? e.message : "Couldn't change the number", false);
    } finally {
      setSaving(false);
    }
  }

  const options = (data?.numbers ?? [])
    .filter((n) => !mine.some((m) => m.number === n.number))
    .map((n) => ({ value: n.number, label: `${formatPhone(n.number)}${n.label ? ` · ${n.label}` : ""}${n.goesTo ? ` (now ${n.goesTo})` : ""}` }));

  return (
    <div className="border-t border-line pt-4">
      <p className="text-xs font-medium text-fg-subtle mb-2">Texting number</p>
      <div className="flex items-start gap-3 justify-between">
        <div className="text-xs text-fg-subtle leading-relaxed max-w-xs flex gap-2">
          <MessageSquareText className="w-3.5 h-3.5 text-fg-subtle shrink-0 mt-0.5" />
          <div>
            <p>The company number whose texts go to them. Anyone texting it reaches their extension.</p>
            {mine.length > 0 && (
              <p className="mt-1.5 text-fg">
                Theirs now: {mine.map((m) => formatPhone(m.number)).join(", ")}
              </p>
            )}
          </div>
        </div>
        <div className="w-56 shrink-0">
          {data?.error ? (
            <p className="text-xs text-ink-rose">{data.error}</p>
          ) : !ext && data ? (
            <p className="text-xs text-fg-subtle">Give them an extension first.</p>
          ) : (
            <Select
              value=""
              onChange={(v) => void assign(v)}
              options={options}
              placeholder={!data ? "Loading…" : mine.length ? "Add another number" : "Pick a number"}
              disabled={!data || saving || options.length === 0}
              searchable
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function AiAccessField({ value, onChange, disabled, staffAccount, holds }: {
  value: string[];
  onChange: (v: string[]) => void;
  disabled: boolean;
  /** Atlantis's own account: the phone-system ability is offered. */
  staffAccount: boolean;
  holds: (page: string) => boolean;
}) {
  const list = AI_ABILITIES.filter((a) => !a.staff || staffAccount);
  return (
    <div className="space-y-1.5">
      {list.map((a) => {
        const on = value.includes(a.key);
        const missing = a.page && !holds(a.page);
        return (
          <label key={a.key} className={`flex items-start gap-2.5 px-3 py-2 rounded-lg border transition-colors ${disabled ? "cursor-not-allowed opacity-70" : "cursor-pointer hover:bg-surface-2"} ${on ? "border-brand/40 bg-brand-tint" : "border-line"}`}>
            <input
              type="checkbox"
              checked={on}
              disabled={disabled}
              onChange={() => onChange(on ? value.filter((k) => k !== a.key) : [...value, a.key])}
              className="mt-0.5 w-3.5 h-3.5 accent-brand cursor-pointer"
            />
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 text-[13px] font-medium text-fg">
                <Sparkles className="w-3 h-3 text-brand-strong" />{a.label}
              </span>
              <span className="block text-[11px] text-fg-subtle">
                {a.hint}
                {missing ? " Needs the page ticked below, or it has nothing to work with." : ""}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}
