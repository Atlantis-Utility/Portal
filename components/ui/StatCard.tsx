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
      <span className="flex items-start justify-between gap-2 w-full">
        <span className="flex items-center gap-1.5 min-w-0 min-h-9">
          <span className="text-[13px] leading-[17px] font-semibold text-fg-muted line-clamp-2">{label}</span>
          {alert && <span className="w-1.5 h-1.5 rounded-full bg-brand animate-pulse shrink-0" aria-hidden />}
        </span>
        {interactive ? (
          <span className="relative w-9 h-9 shrink-0">
            <span className={`absolute inset-0 rounded-full flex items-center justify-center transition-opacity group-hover:opacity-0 ${tone}`}>
              <Icon className="w-4 h-4" />
            </span>
            <span className="absolute inset-0 rounded-full flex items-center justify-center bg-brand text-white opacity-0 transition-opacity group-hover:opacity-100">
              <ArrowUpRight className="w-4 h-4" />
            </span>
          </span>
        ) : (
          <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${tone}`}>
            <Icon className="w-4 h-4" />
          </span>
        )}
      </span>
      <span className="block mt-3">
        {loading
          ? <span className="inline-block w-12 h-8 rounded-md bg-surface-3 animate-pulse align-middle" />
          : <span className="block font-display text-[30px] leading-9 font-bold text-fg tabular-nums tracking-[-0.02em] truncate">{value}</span>}
      </span>
      {hint && <span className="block text-xs text-fg-subtle mt-0.5 truncate">{hint}</span>}
    </>
  );
  const cls = `group flex flex-col items-start text-left bg-surface border rounded-[16px] px-5 py-4 shadow-xs transition-[border-color,box-shadow,transform] ${
    active ? "border-brand ring-4 ring-brand/15" : "border-line"
  } ${interactive ? "hover:border-line-strong hover:shadow-sm hover:-translate-y-px" : ""}`;
  if (href) return <Link href={href} className={cls}>{body}</Link>;
  if (onClick) return <button type="button" onClick={onClick} className={cls}>{body}</button>;
  return <div className={cls}>{body}</div>;
}
