"use client";

import Select from "@/components/ui/Select";

/** Small building blocks shared by the Phone system sections. */

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={`shrink-0 w-[46px] h-7 rounded-full flex items-center p-0.5 transition-colors duration-200 disabled:opacity-50 ${on ? "bg-switch-on" : "bg-fill-strong"}`}
    >
      <span className={`w-6 h-6 rounded-full bg-[#fff] shadow-[0_2px_6px_rgb(0_0_0/0.2)] transition-transform duration-200 ${on ? "translate-x-[18px]" : ""}`} />
    </button>
  );
}

/** A title and hint on the left, a control on the right: the iOS settings row. */
export function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-fg">{title}</span>
        {hint && <span className="block text-[13px] text-fg-muted">{hint}</span>}
      </span>
      {children}
    </div>
  );
}

export function Field({ label, hint, children, optional }: { label: string; hint?: string; optional?: boolean; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="field-label">{label}{optional && <span className="font-normal text-fg-subtle"> (optional)</span>}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export const TIME_ZONES: Array<[string, string]> = [
  ["US/Pacific", "Pacific"], ["US/Mountain", "Mountain"], ["US/Arizona", "Arizona"], ["US/Central", "Central"],
  ["US/Eastern", "Eastern"], ["US/Alaska", "Alaska"], ["US/Hawaii", "Hawaii"],
];

export type TargetType = "extension" | "voicemail" | "queue" | "attendant" | "number" | "other";
export interface Target { type: TargetType; value: string }
export interface Choice { user: string; name: string }

/**
 * "Where should this go?": off, an extension, someone's voicemail, a queue,
 * or an outside number. One picker for every forward and ring-also.
 */
export function TargetPicker({
  value, onChange, people, queues, allowOff = true, label,
}: {
  value: Target | null;
  onChange: (t: Target | null) => void;
  people: Choice[];
  queues: Choice[];
  allowOff?: boolean;
  label: string;
}) {
  const type = value?.type ?? "off";
  const kinds: Array<[string, string]> = [
    ...(allowOff ? [["off", "Off"] as [string, string]] : []),
    ["extension", "Extension"], ["voicemail", "Voicemail"], ["queue", "Queue"], ["number", "Outside number"],
    ...(type === "attendant" || type === "other" ? [[type, type === "attendant" ? "Auto attendant" : "Other"] as [string, string]] : []),
  ];
  const list = type === "queue" ? queues : people;
  return (
    <div className="grid grid-cols-[9.5rem_minmax(0,1fr)] gap-2" aria-label={label}>
      <select
        className="input"
        value={type}
        aria-label={`${label}: type`}
        onChange={(e) => {
          const t = e.target.value;
          if (t === "off") onChange(null);
          else onChange({ type: t as TargetType, value: t === "number" ? "" : (t === "queue" ? queues[0]?.user : people[0]?.user) ?? "" });
        }}
      >
        {kinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      {type === "off" ? (
        <span className="input flex items-center text-fg-subtle">Not forwarded</span>
      ) : type === "number" ? (
        <input
          className="input tabular-nums"
          inputMode="tel"
          placeholder="(805) 555-0100"
          value={value?.value ?? ""}
          aria-label={`${label}: number`}
          onChange={(e) => onChange({ type: "number", value: e.target.value.replace(/[^\d+]/g, "") })}
        />
      ) : type === "attendant" || type === "other" ? (
        <span className="input flex items-center text-fg-muted truncate">{value?.value}</span>
      ) : (
        <Select
          searchable
          value={value?.value ?? ""}
          onChange={(v) => onChange({ type: type as TargetType, value: v })}
          options={list.map((p) => ({ value: p.user, label: `${p.user}${p.name ? ` · ${p.name}` : ""}` }))}
          placeholder="Choose"
          showUnlistedValue
        />
      )}
    </div>
  );
}

/** "Changing: name, caller ID" above a Save button. */
export function ChangeSummary({ items }: { items: string[] }) {
  if (!items.length) return <p className="text-[13px] text-fg-subtle">No changes yet.</p>;
  return <p className="text-[13px] text-fg-muted">Changing: <span className="text-fg">{items.join(", ")}</span></p>;
}
