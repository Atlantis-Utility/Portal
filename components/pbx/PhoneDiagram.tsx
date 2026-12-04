"use client";

/**
 * A desk phone, drawn: the screen shows each line key's label beside its
 * key, as a Yealink does, and the key being edited lights up. Keys past one
 * screenful sit on later pages (the phone's page key), so the drawing turns
 * to the page the selected key is on. Clicking a key selects it.
 *
 * Yealink T5x/T4x: 10 keys a page (5 each side of the screen), 3 pages on a
 * T54W; the T53W shows 8 (4 a side). Other models get the T54W layout.
 */

export interface DiagramKey { label: string; kind: string }

export function keysPerPage(model: string): number {
  return /T53|T43|T33/i.test(model) ? 8 : 10;
}

const KIND_TONE: Record<string, string> = {
  line: "var(--color-ink-green, #16a34a)",
  "shared-line": "var(--color-ink-green, #16a34a)",
  park: "var(--color-ink-amber, #d97706)",
  blf: "var(--color-ink-blue, #2563eb)",
  queue: "var(--color-ink-violet, #7c3aed)",
  timeframe: "var(--color-ink-violet, #7c3aed)",
};

export default function PhoneDiagram({ model, keys, selected, onSelect }: {
  model: string;
  /** Every key in order; null for an unassigned one. */
  keys: Array<DiagramKey | null>;
  /** 0-based index of the key being edited, or null. */
  selected: number | null;
  onSelect: (i: number) => void;
}) {
  const per = keysPerPage(model);
  const side = per / 2;
  const pages = Math.max(1, Math.ceil(Math.max(keys.length, 1) / per));
  const page = selected === null ? 0 : Math.floor(selected / per);
  const first = page * per;

  // Geometry (viewBox units).
  const W = 520, H = 330;
  const scr = { x: 96, y: 34, w: 328, h: 186 };
  const rowH = scr.h / side;

  const slot = (i: number) => {
    const n = first + i;
    const left = i < side;
    const r = left ? i : i - side;
    return { n, left, cy: scr.y + rowH * r + rowH / 2 };
  };

  return (
    <div className="select-none">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`${model} line keys, page ${page + 1} of ${pages}`}>
        {/* Base and keypad deck */}
        <path d={`M28 262 L492 262 L510 312 Q512 324 498 324 L22 324 Q8 324 10 312 Z`} fill="var(--color-surface-2, #f1f1f4)" stroke="var(--color-line, #d4d4d8)" strokeWidth="2" />
        {/* Display housing */}
        <rect x="50" y="10" width="420" height="246" rx="18" fill="var(--color-surface, #fff)" stroke="var(--color-line, #d4d4d8)" strokeWidth="2" />
        {/* Screen */}
        <rect x={scr.x} y={scr.y} width={scr.w} height={scr.h} rx="6" fill="#0f172a" />
        <line x1={scr.x + scr.w / 2} y1={scr.y + 8} x2={scr.x + scr.w / 2} y2={scr.y + scr.h - 8} stroke="#334155" strokeWidth="1" />

        {Array.from({ length: per }, (_, i) => {
          const { n, left, cy } = slot(i);
          const k = keys[n];
          const on = selected === n;
          const tone = k ? KIND_TONE[k.kind] ?? "#94a3b8" : "#475569";
          const kx = left ? 64 : 434;
          const label = k?.label ?? "";
          return (
            <g key={i} onClick={() => n < keys.length && onSelect(n)} className={n < keys.length ? "cursor-pointer" : undefined}>
              {/* Highlight band on screen */}
              {on && <rect x={left ? scr.x + 3 : scr.x + scr.w / 2 + 2} y={cy - rowH / 2 + 3} width={scr.w / 2 - 5} height={rowH - 6} rx="4" fill="var(--color-brand, #0a84ff)" opacity="0.9" />}
              {/* Physical key */}
              <rect x={kx} y={cy - 7} width="22" height="14" rx="7"
                fill={on ? "var(--color-brand, #0a84ff)" : "var(--color-surface-2, #e4e4e7)"}
                stroke={on ? "var(--color-brand, #0a84ff)" : "var(--color-line, #d4d4d8)"} strokeWidth="1.5" />
              {/* LED */}
              <circle cx={left ? kx - 6 : kx + 28} cy={cy} r="2.6" fill={k ? tone : "transparent"} opacity={k ? 0.9 : 0} />
              {/* Label on the screen */}
              {k && (
                <text x={left ? scr.x + 10 : scr.x + scr.w - 10} y={cy + 4} textAnchor={left ? "start" : "end"}
                  fontSize="13" fontWeight={on ? 700 : 500} fill={on ? "#fff" : "#e2e8f0"} fontFamily="Inter, system-ui, sans-serif">
                  {label.length > 17 ? `${label.slice(0, 16)}…` : label}
                </text>
              )}
              {n < keys.length && (
                <text x={left ? scr.x + 10 : scr.x + scr.w - 10} y={cy - 10} textAnchor={left ? "start" : "end"} fontSize="8" fill={on ? "#dbeafe" : "#64748b"} fontFamily="Inter, system-ui, sans-serif">
                  {n + 1}
                </text>
              )}
            </g>
          );
        })}

        {/* Page dots */}
        {pages > 1 && Array.from({ length: pages }, (_, p) => (
          <circle key={p} cx={W / 2 - (pages - 1) * 7 + p * 14} cy={scr.y + scr.h + 14} r="3.2" fill={p === page ? "var(--color-brand, #0a84ff)" : "var(--color-line, #d4d4d8)"} />
        ))}

        {/* Soft keys */}
        {[0, 1, 2, 3].map((i) => <rect key={i} x={140 + i * 64} y={238} width="48" height="9" rx="4.5" fill="var(--color-surface-2, #e4e4e7)" />)}
        {/* Keypad, in outline on the deck */}
        <circle cx="90" cy="292" r="20" fill="var(--color-surface, #fff)" stroke="var(--color-line, #d4d4d8)" strokeWidth="1.5" />
        {Array.from({ length: 12 }, (_, i) => (
          <rect key={i} x={150 + i * 21} y={284} width="16" height="14" rx="3.5" fill="var(--color-surface, #fff)" stroke="var(--color-line, #d4d4d8)" strokeWidth="1.2" />
        ))}
        {Array.from({ length: 4 }, (_, i) => (
          <rect key={i} x={410 + i * 22} y={284} width="16" height="14" rx="3.5" fill="var(--color-surface-2, #e4e4e7)" />
        ))}
      </svg>
      <p className="text-center text-[12px] text-fg-subtle -mt-1">
        {model.replace(/^Yealink\s+/i, "Yealink ")}{pages > 1 ? ` · page ${page + 1} of ${pages}` : ""}
      </p>
    </div>
  );
}
