"use client";

/**
 * A Yealink T54W, drawn: the corded handset on the left, the 4.3" colour
 * screen with each line key's label beside its key (5 a side), the four soft
 * keys under it, and the deck with the function keys, dial pad, navigation
 * ring, volume bar, speaker and mute. The key being edited lights up, and
 * keys past one screenful sit on later pages (the phone's page key), so the
 * drawing turns to the page the selected key is on. Clicking a key selects it.
 *
 * The T53W shows 8 keys a page (4 a side); other models get the T54W layout.
 * The phone is charcoal in both themes, as the real one is.
 */

export interface DiagramKey { label: string; kind: string }

export function keysPerPage(model: string): number {
  return /T53|T43|T33/i.test(model) ? 8 : 10;
}

// LED / icon colour per kind, as the phone's own key LEDs read.
const KIND_TONE: Record<string, string> = {
  line: "#22c55e",
  "shared-line": "#22c55e",
  park: "#f59e0b",
  blf: "#60a5fa",
  queue: "#a78bfa",
  timeframe: "#a78bfa",
  speed: "#38bdf8",
  dtmf: "#38bdf8",
};
const KIND_GLYPH: Record<string, string> = {
  line: "L", "shared-line": "S", park: "P", blf: "", queue: "Q", timeframe: "T", speed: "#", dtmf: "D",
};

// Body colours.
const BODY = "#2a2c30";
const BODY_EDGE = "#1a1b1e";
const KEY = "#3b3e44";
const KEY_EDGE = "#4a4e55";
const INK = "#c9ccd2";
const BRAND = "var(--color-brand, #0a84ff)";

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
  const W = 640, H = 400;
  const scr = { x: 186, y: 40, w: 368, h: 204 };
  const bar = 20;             // status bar
  const soft = 22;            // soft-key labels at the bottom of the screen
  const rowsTop = scr.y + bar + 4;
  const rowsH = scr.h - bar - soft - 14;
  const rowH = rowsH / side;
  const mid = scr.x + scr.w / 2;

  const slot = (i: number) => {
    const n = first + i;
    const left = i < side;
    const r = left ? i : i - side;
    return { n, left, cy: rowsTop + rowH * r + rowH / 2 };
  };

  const dial = [["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", ""], ["#", ""]];

  return (
    <div className="select-none">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`${model} line keys, page ${page + 1} of ${pages}`}>
        <defs>
          <linearGradient id="t54-body" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#34363b" />
            <stop offset="1" stopColor={BODY} />
          </linearGradient>
          <linearGradient id="t54-screen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0c2747" />
            <stop offset="0.55" stopColor="#0a1c33" />
            <stop offset="1" stopColor="#081426" />
          </linearGradient>
          <linearGradient id="t54-handset" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#1f2023" />
            <stop offset="0.5" stopColor="#2c2e32" />
            <stop offset="1" stopColor="#1f2023" />
          </linearGradient>
        </defs>

        {/* Shadow */}
        <ellipse cx={W / 2 + 10} cy={H - 6} rx={290} ry={6} fill="#000" opacity="0.12" />

        {/* Handset on its cradle, left */}
        <rect x="14" y="20" width="104" height="362" rx="46" fill="url(#t54-handset)" stroke={BODY_EDGE} strokeWidth="2" />
        <rect x="40" y="44" width="52" height="58" rx="24" fill="#18191c" />
        {Array.from({ length: 3 }, (_, r) => Array.from({ length: 4 }, (_, c) => (
          <circle key={`e${r}${c}`} cx={53 + c * 9} cy={62 + r * 10} r="1.6" fill="#3a3c41" />
        )))}
        <rect x="40" y="300" width="52" height="58" rx="24" fill="#18191c" />
        {Array.from({ length: 3 }, (_, r) => Array.from({ length: 4 }, (_, c) => (
          <circle key={`m${r}${c}`} cx={53 + c * 9} cy={318 + r * 10} r="1.6" fill="#3a3c41" />
        )))}

        {/* Body */}
        <rect x="108" y="10" width="522" height="380" rx="26" fill="url(#t54-body)" stroke={BODY_EDGE} strokeWidth="2" />
        {/* Message light, top right */}
        <rect x="586" y="20" width="28" height="5" rx="2.5" fill="#ef4444" opacity="0.85" />

        {/* Screen bezel and screen */}
        <rect x={scr.x - 10} y={scr.y - 10} width={scr.w + 20} height={scr.h + 20} rx="8" fill="#0d0e10" />
        <rect x={scr.x} y={scr.y} width={scr.w} height={scr.h} rx="3" fill="url(#t54-screen)" />
        <text x="140" y="283" fontSize="9" fontWeight="700" fill="#6b6f77" fontFamily="Inter, system-ui, sans-serif" letterSpacing="0.5">Yealink</text>

        {/* Status bar */}
        <rect x={scr.x} y={scr.y} width={scr.w} height={bar} fill="#000" opacity="0.28" />
        <text x={scr.x + 8} y={scr.y + 14} fontSize="10" fill="#e2e8f0" fontFamily="Inter, system-ui, sans-serif">10:42 AM</text>
        <text x={scr.x + scr.w - 8} y={scr.y + 14} fontSize="10" textAnchor="end" fill="#e2e8f0" fontFamily="Inter, system-ui, sans-serif">Fri, Dec 4</text>
        {/* Wi-Fi mark */}
        <g transform={`translate(${mid}, ${scr.y + 14})`} stroke="#e2e8f0" strokeWidth="1.3" fill="none" strokeLinecap="round">
          <path d="M-6 -4 Q0 -9 6 -4" /><path d="M-3.5 -1.5 Q0 -4.5 3.5 -1.5" />
          <circle cx="0" cy="1.2" r="0.9" fill="#e2e8f0" stroke="none" />
        </g>

        {Array.from({ length: per }, (_, i) => {
          const { n, left, cy } = slot(i);
          const k = keys[n];
          const exists = n < keys.length;
          const on = selected === n;
          const tone = k ? KIND_TONE[k.kind] ?? "#94a3b8" : "transparent";
          const glyph = k ? KIND_GLYPH[k.kind] ?? "" : "";
          const kx = left ? 136 : 574;          // physical key, outside the screen
          const ix = left ? scr.x + 12 : scr.x + scr.w - 12; // icon on screen
          const tx = left ? scr.x + 24 : scr.x + scr.w - 24; // label on screen
          const label = k?.label ?? "";
          return (
            <g key={i} onClick={() => exists && onSelect(n)} className={exists ? "cursor-pointer" : undefined}>
              {/* Row on screen */}
              {on && <rect x={left ? scr.x + 3 : mid + 2} y={cy - rowH / 2 + 3} width={scr.w / 2 - 5} height={rowH - 6} rx="4" fill={BRAND} />}
              {/* Physical line key with its LED */}
              <rect x={kx} y={cy - 9} width="30" height="18" rx="4"
                fill={on ? BRAND : KEY} stroke={on ? BRAND : KEY_EDGE} strokeWidth="1.2" />
              <rect x={left ? kx + 4 : kx + 21} y={cy - 2} width="5" height="4" rx="1" fill={k ? tone : "#24262a"} opacity={k ? 1 : 0.8} />
              {/* Icon and label on the screen */}
              {k && (
                <>
                  {k.kind === "blf"
                    ? <g transform={`translate(${ix}, ${cy})`} fill={on ? "#fff" : tone}><circle cx="0" cy="-2.6" r="2.6" /><path d="M-4.6 5 Q0 -1.6 4.6 5 Z" /></g>
                    : (
                      <>
                        <rect x={ix - 5.5} y={cy - 5.5} width="11" height="11" rx="2.5" fill={on ? "#fff" : tone} opacity={on ? 0.95 : 0.9} />
                        <text x={ix} y={cy + 3.3} textAnchor="middle" fontSize="8" fontWeight="700" fill={on ? BRAND : "#0b1a2e"} fontFamily="Inter, system-ui, sans-serif">{glyph}</text>
                      </>
                    )}
                  <text x={tx} y={cy + 4.5} textAnchor={left ? "start" : "end"}
                    fontSize="13" fontWeight={on ? 700 : 500} fill="#fff" fontFamily="Inter, system-ui, sans-serif">
                    {label.length > 16 ? `${label.slice(0, 15)}…` : label}
                  </text>
                </>
              )}
              {exists && !k && on && (
                <text x={tx} y={cy + 4.5} textAnchor={left ? "start" : "end"} fontSize="12" fill="#dbeafe" fontFamily="Inter, system-ui, sans-serif">Empty</text>
              )}
            </g>
          );
        })}

        {/* Page dots, above the soft-key labels */}
        {pages > 1 && Array.from({ length: pages }, (_, p) => (
          <circle key={p} cx={mid - (pages - 1) * 6 + p * 12} cy={scr.y + scr.h - soft - 6} r="2.6" fill={p === page ? "#fff" : "#475569"} />
        ))}
        {/* Soft-key labels */}
        <rect x={scr.x} y={scr.y + scr.h - soft} width={scr.w} height={soft} fill="#000" opacity="0.32" />
        {["History", "Directory", "DND", "Menu"].map((s, i) => (
          <text key={s} x={scr.x + scr.w * (i + 0.5) / 4} y={scr.y + scr.h - 7} textAnchor="middle" fontSize="10.5" fill="#e2e8f0" fontFamily="Inter, system-ui, sans-serif">{s}</text>
        ))}

        {/* Soft keys under the screen */}
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x={scr.x + scr.w * (i + 0.5) / 4 - 30} y={scr.y + scr.h + 14} width="60" height="10" rx="5" fill={KEY} stroke={KEY_EDGE} strokeWidth="1" />
        ))}

        {/* Deck */}
        <line x1="128" y1="290" x2="610" y2="290" stroke={BODY_EDGE} strokeWidth="1.5" />

        {/* Function keys, left */}
        {["Hold", "Conf", "Trans", "Redial"].map((f, i) => {
          const x = 140 + (i % 2) * 52, y = 302 + Math.floor(i / 2) * 40;
          return (
            <g key={f}>
              <rect x={x} y={y} width="44" height="28" rx="6" fill={KEY} stroke={KEY_EDGE} strokeWidth="1" />
              <text x={x + 22} y={y + 18} textAnchor="middle" fontSize="9" fill={INK} fontFamily="Inter, system-ui, sans-serif">{f}</text>
            </g>
          );
        })}

        {/* Dial pad */}
        {dial.map(([d, l], i) => {
          const x = 268 + (i % 3) * 48, y = 298 + Math.floor(i / 3) * 22;
          return (
            <g key={d}>
              <rect x={x} y={y} width="42" height="18" rx="5" fill={KEY} stroke={KEY_EDGE} strokeWidth="1" />
              <text x={l ? x + 14 : x + 21} y={y + 13} textAnchor="middle" fontSize="11" fontWeight="600" fill="#eef0f3" fontFamily="Inter, system-ui, sans-serif">{d}</text>
              {l && <text x={x + 29} y={y + 12.5} textAnchor="middle" fontSize="6" fill="#9ca0a8" fontFamily="Inter, system-ui, sans-serif">{l}</text>}
            </g>
          );
        })}

        {/* Navigation ring and OK */}
        <circle cx="452" cy="330" r="30" fill={KEY} stroke={KEY_EDGE} strokeWidth="1.2" />
        <circle cx="452" cy="330" r="12" fill="#2f3237" stroke={KEY_EDGE} strokeWidth="1" />
        <text x="452" y="333.5" textAnchor="middle" fontSize="8.5" fontWeight="700" fill={INK} fontFamily="Inter, system-ui, sans-serif">OK</text>
        {[[0, -21], [21, 0], [0, 21], [-21, 0]].map(([dx, dy], i) => (
          <circle key={i} cx={452 + dx} cy={330 + dy} r="1.6" fill="#8b8f97" />
        ))}

        {/* Volume, speaker, mute, headset */}
        <rect x="500" y="304" width="96" height="16" rx="8" fill={KEY} stroke={KEY_EDGE} strokeWidth="1" />
        <text x="512" y="315.5" fontSize="11" fill={INK} fontFamily="Inter, system-ui, sans-serif">−</text>
        <text x="584" y="315.5" textAnchor="end" fontSize="11" fill={INK} fontFamily="Inter, system-ui, sans-serif">+</text>
        {[["Headset", 500], ["Mute", 534], ["Spkr", 568]].map(([f, x]) => (
          <g key={f as string}>
            <rect x={x as number} y="332" width="28" height="24" rx="6" fill={KEY} stroke={KEY_EDGE} strokeWidth="1" />
            <text x={(x as number) + 14} y="347.5" textAnchor="middle" fontSize="6.5" fill={INK} fontFamily="Inter, system-ui, sans-serif">{f}</text>
          </g>
        ))}
      </svg>
      <p className="text-center text-[12px] text-fg-subtle -mt-0.5">
        {model.replace(/^Yealink\s+/i, "Yealink ")}{pages > 1 ? ` · page ${page + 1} of ${pages}` : ""}
      </p>
    </div>
  );
}
