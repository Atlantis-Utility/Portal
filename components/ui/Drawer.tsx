"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { DialogFooter, DialogHeader } from "@/components/ui/DialogParts";

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  /** A small icon beside the title. */
  icon?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
  width?: "md" | "lg" | "xl";
}

export default function Drawer({
  open,
  onClose,
  title,
  subtitle,
  icon,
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
        <DialogHeader title={title} subtitle={subtitle} icon={icon} onClose={onClose} />

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5">{children}</div>

        {footer && <DialogFooter>{footer}</DialogFooter>}
      </div>
    </div>
);
  return typeof document === "undefined" ? layer : createPortal(layer, document.body);
}
