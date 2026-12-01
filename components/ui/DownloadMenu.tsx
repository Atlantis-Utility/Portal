"use client";

import { useEffect, useRef, useState } from "react";
import { Download, FileSpreadsheet, FileText } from "lucide-react";

interface DownloadMenuProps {
  onExportCsv: () => void;
  onExportPdf: () => void;
  disabled?: boolean;
}

export default function DownloadMenu({ onExportCsv, onExportPdf, disabled }: DownloadMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="btn btn-secondary"
      >
        <Download />
        Download
      </button>

      {open && (
        <div className="absolute z-50 right-0 mt-1.5 w-44 bg-surface border border-line rounded-xl shadow-lg p-1">
          <button
            type="button"
            onClick={() => { setOpen(false); onExportCsv(); }}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm text-left text-fg hover:bg-surface-3 transition-colors"
          >
            <FileSpreadsheet className="w-4 h-4 text-fg-subtle shrink-0" />
            Export as CSV
          </button>
          <button
            type="button"
            onClick={() => { setOpen(false); onExportPdf(); }}
            className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm text-left text-fg hover:bg-surface-3 transition-colors"
          >
            <FileText className="w-4 h-4 text-fg-subtle shrink-0" />
            Export as PDF
          </button>
        </div>
      )}
    </div>
  );
}
