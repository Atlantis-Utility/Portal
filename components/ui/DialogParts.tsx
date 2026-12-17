import type { ReactNode } from "react";
import { X } from "lucide-react";

/**
 * The one header and footer every form in the portal wears, in a drawer
 * (Drawer) or a centred window (Modal): an optional icon, the title in the
 * display font with a line under it, a close button; the footer on sand with
 * the secondary action first and the primary one last.
 */
export function DialogHeader({ title, subtitle, icon, iconPlain, onClose, closeDisabled }: {
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  /** The icon is its own badge (a logo, an avatar): shown as it is, without the orange circle. */
  iconPlain?: boolean;
  onClose: () => void;
  closeDisabled?: boolean;
}) {
  return (
    <div className="flex items-start gap-3 px-4 sm:px-6 py-4 border-b border-line shrink-0">
      {icon && iconPlain && <span className="shrink-0">{icon}</span>}
      {icon && !iconPlain && (
        <span className="w-9 h-9 rounded-full bg-brand-tint text-brand-strong flex items-center justify-center shrink-0 [&>svg]:w-[18px] [&>svg]:h-[18px]">
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1 self-center">
        <h2 className="font-display text-[17px] leading-6 font-bold tracking-[-0.015em] text-fg wrap-break-word">{title}</h2>
        {subtitle && <p className="text-[13px] text-fg-muted mt-0.5 wrap-break-word">{subtitle}</p>}
      </div>
      <button
        type="button"
        onClick={onClose}
        disabled={closeDisabled}
        className="btn btn-ghost btn-sm btn-icon -mr-1.5 shrink-0"
        aria-label="Close"
        data-tip="Close"
      >
        <X />
      </button>
    </div>
  );
}

export function DialogFooter({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="shrink-0 border-t border-line bg-surface-2 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-end gap-2 sm:gap-3 [&>button]:flex-1 sm:[&>button]:flex-none">
      {note && <div className="mr-auto text-xs text-fg-subtle flex items-center gap-1.5 basis-full sm:basis-auto">{note}</div>}
      {children}
    </div>
  );
}
