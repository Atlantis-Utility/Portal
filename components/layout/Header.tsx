interface HeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  /** Tighter bottom margin, for pages that want the content below closer to the title. */
  compact?: boolean;
  /** Overrides the default/compact bottom margin entirely — for pages controlling their own spacing. */
  className?: string;
}

/**
 * The title block at the top of every page: the title, one line saying what
 * the page is for, and the page's actions on the right. Plain on purpose -
 * the sidebar and the breadcrumb already say where you are.
 */
export default function Header({ title, subtitle, actions, compact, className }: HeaderProps) {
  const margin = className ?? (compact ? "mb-4" : "mb-6");
  return (
    <div className={`flex flex-wrap items-end justify-between gap-x-4 gap-y-3 ${margin}`}>
      <div className="min-w-0">
        <h1 className="font-display text-[26px] leading-8 font-bold tracking-[-0.02em] text-fg">{title}</h1>
        {subtitle && <p className="text-[15px] text-fg-muted mt-1 max-w-2xl">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2 flex-wrap">{actions}</div>}
    </div>
  );
}
