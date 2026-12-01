"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

/**
 * The one KPI card used across the app: the label and a small icon on top,
 * the number under them, an optional hint under that.
 *
 *   Need a reply          [icon]
 *   114
 *   since yesterday
 *
 * A link (href), a button (onClick) or plain; `active` rings it when it's
 * the filter in force, `alert` adds a small pulsing dot.
 */

export interface StatCardProps {
  label: string;
  value: React.ReactNode;
  icon: React.ElementType;
  /** Tint + ink classes for the icon tile, e.g. "bg-tint-blue text-ink-blue". */
  tone: string;
  hint?: string;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  alert?: boolean;
  /** Shows a placeholder where the number goes. */
  loading?: boolean;
}

export default function StatCard({ label, value, icon: Icon, tone, hint, href, onClick, active, alert, loading }: StatCardProps) {
  const interactive = Boolean(href || onClick);
  const body = (
    <>
      <span className="flex items-center justify-between gap-3 w-full">
        <span className="flex items-center gap-1.5 min-w-0">
          <span className="text-[13px] font-medium text-fg-muted truncate">{label}</span>
          {alert && <span className="w-1.5 h-1.5 rounded-full bg-ink-rose animate-pulse shrink-0" aria-hidden />}
        </span>
        {interactive ? (
          <span className="relative w-7 h-7 shrink-0">
            <span className={`absolute inset-0 rounded-full flex items-center justify-center transition-opacity group-hover:opacity-0 ${tone}`}>
              <Icon className="w-3.5 h-3.5" />
            </span>
            <span className="absolute inset-0 rounded-full flex items-center justify-center bg-fill text-fg opacity-0 transition-opacity group-hover:opacity-100">
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </span>
        ) : (
          <span className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${tone}`}>
            <Icon className="w-3.5 h-3.5" />
          </span>
        )}
      </span>
      <span className="block mt-2">
        {loading
          ? <span className="inline-block w-12 h-7 rounded-md bg-surface-3 animate-pulse align-middle" />
          : <span className="block text-[26px] leading-8 font-semibold text-fg tabular-nums tracking-[-0.02em] truncate">{value}</span>}
      </span>
      {hint && <span className="block text-xs text-fg-subtle mt-0.5 truncate">{hint}</span>}
    </>
  );
  const cls = `group flex flex-col items-start text-left bg-surface border rounded-[14px] px-4 py-3.5 shadow-xs transition-[border-color,box-shadow] ${
    active ? "border-brand ring-4 ring-brand/15" : "border-line/70"
  } ${interactive ? "hover:border-line-strong hover:shadow-sm" : ""}`;
  if (href) return <Link href={href} className={cls}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={cls}>{body}</button>;
  return <div className={cls}>{body}</div>;
}
