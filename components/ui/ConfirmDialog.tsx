"use client";

import { AlertTriangle, Trash2 } from "lucide-react";
import Overlay from "@/components/ui/Overlay";

interface Props {
  open:        boolean;
  title:       string;
  description: string;
  confirmLabel?: string;
  onConfirm:   () => void;
  onCancel:    () => void;
  loading?:    boolean;
  variant?:    "danger" | "warning";
}

export default function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Delete",
  onConfirm,
  onCancel,
  loading = false,
  variant = "danger",
}: Props) {
  if (!open) return null;

  const isDanger = variant === "danger";

  return (
    // Escape and the backdrop are Overlay's job, in one place rather than
    // one implementation per dialog. Not dismissable mid-action, so a click
    // can't leave the caller waiting on an answer that never comes.
    <Overlay
      onDismiss={onCancel}
      dismissable={!loading}
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/40 backdrop-blur-sm px-4"
    >
      <div className="bg-surface rounded-[18px] border border-line/70 shadow-lg w-full max-w-sm p-5">
        {/* Icon */}
        <div className={`w-10 h-10 rounded-full flex items-center justify-center mb-4 ${
          isDanger ? "bg-tint-rose" : "bg-tint-amber"
        }`}>
          {isDanger
            ? <Trash2 className="w-5 h-5 text-ink-rose" />
            : <AlertTriangle className="w-5 h-5 text-ink-amber" />
          }
        </div>

        <h2 className="text-[15px] font-semibold text-fg mb-1">{title}</h2>
        <p className="text-sm text-fg-muted leading-relaxed mb-5 whitespace-pre-line">{description}</p>

        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            disabled={loading}
            className="btn btn-secondary"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={loading}
            className={`btn ${isDanger ? "btn-danger" : "bg-ink-amber text-white shadow-xs hover:bg-ink-amber/90"}`}
          >
            {loading ? "Please wait…" : confirmLabel}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
