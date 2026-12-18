"use client";

import { useMemo, useState } from "react";
import { Building2, Check, Lock, Search, Users } from "lucide-react";
import PersonAvatar from "@/components/ui/PersonAvatar";

/**
 * "Who can see this": just me, the people I pick, or everyone at the
 * company. One control for every form that asks it (tasks, contacts), so
 * the choice reads the same everywhere.
 */
export type Visibility = "personal" | "selected" | "company";

export interface VisibilityPerson {
  /** What's stored for them: an email (contacts) or a name (tasks). */
  key: string;
  name: string;
  email?: string;
}

interface Props {
  value: Visibility;
  onChange: (v: Visibility) => void;
  people: VisibilityPerson[];
  selected: string[];
  onSelectedChange: (keys: string[]) => void;
  /** Per-form wording under each choice. */
  hints?: Partial<Record<Visibility, string>>;
  label?: string;
  disabled?: boolean;
}

const OPTIONS: Array<{ v: Visibility; label: string; Icon: typeof Lock; hint: string }> = [
  { v: "personal", label: "Just me", Icon: Lock, hint: "Only you can see it" },
  { v: "selected", label: "Selected", Icon: Users, hint: "You and the people you choose" },
  { v: "company", label: "Everyone", Icon: Building2, hint: "Everyone at the company" },
];

export default function VisibilityPicker({ value, onChange, people, selected, onSelectedChange, hints, label = "Who can see this", disabled }: Props) {
  const [q, setQ] = useState("");
  const chosen = useMemo(() => new Set(selected), [selected]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? people.filter((p) => p.name.toLowerCase().includes(t) || (p.email ?? "").toLowerCase().includes(t)) : people;
  }, [people, q]);
  const toggle = (k: string) => onSelectedChange(chosen.has(k) ? selected.filter((x) => x !== k) : [...selected, k]);

  return (
    <div>
      <p className="field-label">{label}</p>
      <div role="radiogroup" aria-label={label} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {OPTIONS.map(({ v, label: l, Icon, hint }) => {
          const on = value === v;
          return (
            <button
              key={v} type="button" role="radio" aria-checked={on} disabled={disabled}
              onClick={() => onChange(v)}
              className={`relative text-left rounded-xl border px-3 py-2.5 transition-colors disabled:opacity-60 ${on ? "border-brand bg-brand-tint" : "border-line bg-surface hover:bg-surface-2"}`}
            >
              <span className="flex items-center gap-2">
                <Icon className={`w-4 h-4 shrink-0 ${on ? "text-brand-strong" : "text-fg-subtle"}`} />
                <span className={`text-[13px] font-semibold ${on ? "text-brand-strong" : "text-fg"}`}>{l}</span>
                {on && <Check className="w-3.5 h-3.5 ml-auto text-brand-strong" />}
              </span>
              <span className="block text-[11.5px] text-fg-muted mt-0.5 leading-snug">{hints?.[v] ?? hint}</span>
            </button>
          );
        })}
      </div>

      {value === "selected" && (
        <div className="mt-2.5 rounded-xl border border-line overflow-hidden">
          <div className="flex items-center gap-2 px-3 h-9 border-b border-line bg-surface-2">
            <Search className="w-3.5 h-3.5 text-fg-subtle shrink-0" />
            <input
              value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person"
              aria-label="Find a person" className="flex-1 bg-transparent text-[13px] outline-none placeholder:text-fg-subtle"
            />
            <span className="text-[11.5px] text-fg-subtle tabular-nums shrink-0">{selected.length} chosen</span>
          </div>
          <ul className="max-h-44 overflow-y-auto divide-y divide-line">
            {shown.length === 0 ? (
              <li className="px-3 py-3 text-[13px] text-fg-muted">{people.length ? "Nobody matches that." : "There's nobody else to choose yet."}</li>
            ) : shown.map((p) => {
              const on = chosen.has(p.key);
              return (
                <li key={p.key}>
                  <button type="button" onClick={() => toggle(p.key)} aria-pressed={on} disabled={disabled}
                    className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-surface-2 transition-colors">
                    <PersonAvatar name={p.name} email={p.email ?? ""} size="sm" tip={false} />
                    <span className="flex-1 min-w-0 text-[13px] text-fg truncate">{p.name}</span>
                    <span className={`w-4 h-4 rounded-[5px] border flex items-center justify-center shrink-0 ${on ? "bg-brand border-brand text-white" : "border-line-strong"}`}>
                      {on && <Check className="w-3 h-3" />}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
