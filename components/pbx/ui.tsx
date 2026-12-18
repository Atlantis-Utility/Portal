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

/* ── Page furniture shared by every section ─────────────────────────────── */

/**
 * A section's heading: its icon tile, the title in the display face and a
 * one-line description. The icon comes from the section the page is in.
 */
export function SectionTitle({ title, description, icon: Icon }: { title: string; description?: string; icon?: React.ElementType }) {
  return (
    <div className="flex items-start gap-3 min-w-0">
      {Icon && (
        <span className="w-10 h-10 rounded-xl bg-brand-tint text-brand-strong flex items-center justify-center shrink-0 mt-0.5">
          <Icon className="w-[18px] h-[18px]" />
        </span>
      )}
      <div className="min-w-0">
        <h2 className="font-display text-[20px] leading-7 font-bold tracking-[-0.01em] text-fg">{title}</h2>
        {description && <p className="text-[13px] leading-5 text-fg-muted">{description}</p>}
      </div>
    </div>
  );
}

export interface SummaryItem {
  label: string;
  value: React.ReactNode;
  hint?: string;
  /** "alert" paints the value rose, "good" green; default is plain. */
  tone?: "alert" | "good" | "warn";
  href?: string;
  onClick?: () => void;
}

/**
 * The numbers that matter for a section, in one strip divided by hairlines
 * (rather than a row of separate cards). Two columns on a phone.
 */
export function Summary({ items, loading }: { items: SummaryItem[]; loading?: boolean }) {
  const cols = items.length >= 4 ? "sm:grid-cols-4" : items.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2";
  return (
    <div className={`card grid grid-cols-2 ${cols} overflow-hidden`}>
      {items.map((it, i) => {
        const tone = it.tone === "alert" ? "text-ink-rose" : it.tone === "good" ? "text-ink-green" : it.tone === "warn" ? "text-ink-amber" : "text-fg";
        const body = (
          <>
            <span className="block text-[12px] font-medium text-fg-muted truncate">{it.label}</span>
            <span className={`block mt-1 font-display text-[24px] leading-7 font-bold tabular-nums ${tone}`}>
              {loading ? <span className="inline-block w-10 h-5 rounded-md bg-fill animate-pulse align-middle" /> : it.value}
            </span>
            {it.hint && <span className="block mt-0.5 text-[12px] text-fg-subtle truncate">{it.hint}</span>}
          </>
        );
        const cls = `flex flex-col justify-start text-left px-4 py-3.5 min-w-0 border-line ${i % 2 ? "border-l" : ""} ${i >= 2 ? "border-t sm:border-t-0" : ""} ${i ? "sm:border-l" : ""}`;
        if (it.href) return <a key={it.label} href={it.href} className={`${cls} hover:bg-surface-2 transition-colors`}>{body}</a>;
        if (it.onClick) return <button key={it.label} type="button" onClick={it.onClick} className={`${cls} hover:bg-surface-2 transition-colors`}>{body}</button>;
        return <div key={it.label} className={cls}>{body}</div>;
      })}
    </div>
  );
}

/** Placeholder rows while a list loads. */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <ul className="divide-y divide-line" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-4 py-3.5">
          <span className="w-9 h-9 rounded-xl bg-fill animate-pulse shrink-0" />
          <span className="flex-1 min-w-0 space-y-1.5">
            <span className="block h-3 rounded bg-fill animate-pulse" style={{ width: `${46 - (i % 3) * 8}%` }} />
            <span className="block h-2.5 rounded bg-fill animate-pulse" style={{ width: `${28 + (i % 2) * 10}%` }} />
          </span>
          <span className="w-14 h-5 rounded-full bg-fill animate-pulse" />
        </li>
      ))}
    </ul>
  );
}

/** A list with nothing in it: an icon, a line, and an optional action. */
export function EmptyState({ icon: Icon, children, action }: { icon?: React.ElementType; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="px-6 py-12 flex flex-col items-center text-center gap-3">
      {Icon && <span className="w-11 h-11 rounded-full bg-fill text-fg-subtle flex items-center justify-center"><Icon className="w-5 h-5" /></span>}
      <p className="text-sm text-fg-muted max-w-sm">{children}</p>
      {action}
    </div>
  );
}
