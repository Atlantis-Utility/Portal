"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: "md" | "lg" | "xl";
}

export default function Drawer({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width = "md",
}: DrawerProps) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    if (open) document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => { document.body.style.overflow = ""; };
  }, [open]);

  if (!open) return null;

  // Into <body>, like Overlay: from inside a page the shell's top bar and
  // sidebar would draw over it.
  const layer = (
    <div className="fixed inset-0 z-50 flex">
      {/* Backdrop */}
      <div
        className="absolute inset-0 bg-black/25 backdrop-blur-[1px]"
        onClick={onClose}
      />

      {/* Panel — full-bleed on phones, fixed width once there's room for it */}
      <div
        className={`absolute right-0 top-0 h-full w-full bg-surface border-l border-line shadow-lg flex flex-col ${
          width === "xl" ? "sm:max-w-275" : width === "lg" ? "sm:max-w-150" : "sm:max-w-120"
        }`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-6 py-4 border-b border-line shrink-0">
          <div className="min-w-0">
            <h2 className="text-[15px] leading-6 font-semibold text-fg wrap-break-word">{title}</h2>
            {subtitle && <p className="text-[13px] text-fg-muted mt-0.5 wrap-break-word">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="btn btn-ghost btn-sm btn-icon -mr-1.5 shrink-0"
            aria-label="Close"
          >
            <X />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">{children}</div>

        {/* Footer — buttons stretch full width when they'd otherwise be cramped */}
        {footer && (
          <div className="shrink-0 border-t border-line bg-surface-2 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-end gap-2 sm:gap-3 [&>button]:flex-1 sm:[&>button]:flex-none">
            {footer}
          </div>
        )}
      </div>
    </div>
);
  return typeof document === "undefined" ? layer : createPortal(layer, document.body);
}
