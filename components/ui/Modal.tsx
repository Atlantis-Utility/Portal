"use client";

import type { ReactNode } from "react";
import Overlay from "@/components/ui/Overlay";
import { DialogFooter, DialogHeader } from "@/components/ui/DialogParts";

/**
 * A centred form window, the short sibling of Drawer: same header, body
 * padding and footer, so every form in the portal reads the same. A sheet
 * from the bottom on phones.
 */
export default function Modal({
  onClose,
  title,
  subtitle,
  icon,
  iconPlain,
  children,
  footer,
  footerNote,
  size = "md",
  dismissable = true,
  label,
}: {
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  iconPlain?: boolean;
  children: ReactNode;
  footer?: ReactNode;
  /** Small print at the left of the footer. */
  footerNote?: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  /** False while saving, so a stray click can't close it mid-write. */
  dismissable?: boolean;
  /** Accessible name when the title isn't plain text. */
  label?: string;
}) {
  const width = size === "xl" ? "sm:max-w-4xl" : size === "lg" ? "sm:max-w-2xl" : size === "sm" ? "sm:max-w-sm" : "sm:max-w-lg";
  return (
    <Overlay
      onDismiss={onClose}
      dismissable={dismissable}
      className="fixed inset-0 z-[60] bg-black/30 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label ?? (typeof title === "string" ? title : undefined)}
        className={`relative w-full ${width} max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-line bg-surface shadow-xl overflow-hidden`}
      >
        <DialogHeader title={title} subtitle={subtitle} icon={icon} iconPlain={iconPlain} onClose={onClose} closeDisabled={!dismissable} />
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">{children}</div>
        {(footer || footerNote) && <DialogFooter note={footerNote}>{footer}</DialogFooter>}
      </div>
    </Overlay>
  );
}
