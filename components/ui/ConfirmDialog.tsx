"use client";

import { useState } from "react";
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
  /**
   * For the most sensitive actions: the confirm button stays off until this
   * is typed (ignoring case and surrounding spaces), so a stray click or an
   * Enter can't go through.
   */
  confirmText?: string;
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
  confirmText,
}: Props) {
  if (!open) return null;
  return <Dialog {...{ title, description, confirmLabel, onConfirm, onCancel, loading, variant, confirmText }} />;
}

// Rendered only while open, so the typed confirmation starts empty each time.
function Dialog({ title, description, confirmLabel, onConfirm, onCancel, loading, variant, confirmText }: Omit<Props, "open">) {
  const [typed, setTyped] = useState("");
  const matches = !confirmText || typed.trim().toLowerCase() === confirmText.trim().toLowerCase();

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

        <h2 className="font-display text-[17px] leading-6 font-bold tracking-[-0.015em] text-fg mb-1">{title}</h2>
        <p className="text-sm text-fg-muted leading-relaxed mb-5 whitespace-pre-line">{description}</p>

        {confirmText && (
          <label className="block mb-5">
            <span className="field-label">Type <span className="font-semibold text-fg">{confirmText}</span> to confirm</span>
            <input
              className="input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && matches && !loading) onConfirm(); }}
              autoFocus
              autoComplete="off"
              spellCheck={false}
              disabled={loading}
            />
          </label>
        )}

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
            disabled={loading || !matches}
            className={`btn ${isDanger ? "btn-danger" : "bg-ink-amber text-white shadow-xs hover:bg-ink-amber/90"}`}
          >
            {loading ? "Please wait…" : confirmLabel}
          </button>
        </div>
      </div>
    </Overlay>
  );
}
