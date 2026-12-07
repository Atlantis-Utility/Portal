"use client";

/**
 * A Yealink T54W, drawn as it sits on a desk: the corded handset on the
 * left, the display raised on its own module at the top right (5 line keys
 * each side of the screen, 4 soft keys under it), and the base with the
 * navigation cluster and volume, the dial pad, and the function keys. The
 * screen shows each line key's label beside its key, and the key being
 * edited lights up. Keys past one screenful sit on later pages (the phone's
 * page key), so the drawing turns to the page the selected key is on.
 * Clicking a key selects it.
 *
 * The T53W shows 8 keys a page (4 a side); other models get the T54W layout.
 * The phone is charcoal in both themes, as the real one is.
 */

export interface DiagramKey { label: string; kind: string }

export function keysPerPage(model: string): number {
  return /T53|T43|T33/i.test(model) ? 8 : 10;
}

/**
 * How the phone pages its keys. Up to one screenful, every key is a key. Past
 * that, the last key of each page becomes the Page key (RingLogix's "Page
 * Scroll"), so each page holds one key fewer: on a T54W, keys 1-9 are page
 * 1, keys 10-18 page 2, and so on. `used` is the number of keys up to and
 * including the last one assigned.
 */
export function pageLayout(model: string, used: number): { slots: number; perPage: number; paged: boolean } {
  const slots = keysPerPage(model);
  const paged = used > slots;
  return { slots, perPage: paged ? slots - 1 : slots, paged };
}

/** Keys up to and including the last one assigned. */
export const usedKeys = (keys: ReadonlyArray<unknown>) => {
  for (let i = keys.length - 1; i >= 0; i--) if (keys[i]) return i + 1;
  return 0;
};

// Icon colour per kind on the screen.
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

const BODY = "#2b2d31";
const EDGE = "#17181b";
const DARK_KEY = "#3d4046";
const DARK_KEY_EDGE = "#4d5158";
const LIGHT_KEY = "#dfe1e5";
const ICON = "#e5e7eb";
const BRAND = "var(--color-brand, #0a84ff)";
const FONT = "Inter, system-ui, sans-serif";

/** Small white icons for the function keys. */
function FnIcon({ kind }: { kind: string }) {
  const s = { stroke: ICON, strokeWidth: 1.4, fill: "none", strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (kind) {
    case "headset":
      return <g {...s}><path d="M-5 2 V-1 A5 5 0 0 1 5 -1 V2" /><rect x="-6.5" y="0.5" width="3" height="4.5" rx="1" fill={ICON} stroke="none" /><rect x="3.5" y="0.5" width="3" height="4.5" rx="1" fill={ICON} stroke="none" /></g>;
    case "mute":
      return <g {...s}><rect x="-2" y="-6" width="4" height="7" rx="2" /><path d="M-4.5 -1 A4.5 4.5 0 0 0 4.5 -1 M0 3.5 V6" /><path d="M-5 -6 L5 5" /></g>;
    case "message":
      return <g {...s}><rect x="-6" y="-4.5" width="12" height="9" rx="1.5" /><path d="M-6 -3.5 L0 1 L6 -3.5" /></g>;
    case "transfer":
      return <g {...s}><path d="M-5 -2 H4 M1.5 -4.5 L4 -2 L1.5 0.5" /><path d="M5 3 H-4 M-1.5 0.5 L-4 3 L-1.5 5.5" /></g>;
    case "redial":
      return <g {...s}><path d="M4.5 -1.5 A5 5 0 1 0 3 3.5" /><path d="M4.8 -5 V-1.3 H1.2" /></g>;
    case "conference":
      return <g {...s}><path d="M-6 -2 V-5 H-3 M3 -5 H6 V-2 M6 2 V5 H3 M-3 5 H-6 V2" /></g>;
    case "speaker":
      return <g {...s}><path d="M-6 -2 H-3.5 L0 -5 V5 L-3.5 2 H-6 Z" fill={ICON} /><path d="M2.5 -2.5 A3.5 3.5 0 0 1 2.5 2.5 M4.5 -4.5 A6.5 6.5 0 0 1 4.5 4.5" /></g>;
    default:
      return null;
  }
}

export default function PhoneDiagram({ model, keys, selected, onSelect }: {
  model: string;
  /** Every key in order; null for an unassigned one. */
  keys: Array<DiagramKey | null>;
  /** 0-based index of the key being edited, or null. */
  selected: number | null;
  onSelect: (i: number) => void;
}) {
  const { slots: per, perPage, paged } = pageLayout(model, usedKeys(keys));
  const side = per / 2;
  const pages = Math.max(1, Math.ceil(Math.max(keys.length, 1) / perPage));
  const page = selected === null ? 0 : Math.min(pages - 1, Math.floor(selected / perPage));
  const first = page * perPage;

  // Geometry (viewBox units).
  const W = 560, H = 500;
  const mod = { x: 196, y: 8, w: 352, h: 236 };                // display module
  const scr = { x: 240, y: 44, w: 264, h: 160 };               // screen
  const bar = 15;                                              // status bar
  const soft = 17;                                             // soft-key labels
  const rowsTop = scr.y + bar + 3;
  const rowH = (scr.h - bar - soft - 12) / side;
  const mid = scr.x + scr.w / 2;
  const base = { x: 118, y: 250, w: 430, h: 214 };

  const slot = (i: number) => {
    const n = first + i;
    const left = i < side;
    const r = left ? i : i - side;
    return { n, left, cy: rowsTop + rowH * r + rowH / 2 };
  };

  const dial: Array<[string, string]> = [["1", ""], ["2", "ABC"], ["3", "DEF"], ["4", "GHI"], ["5", "JKL"], ["6", "MNO"], ["7", "PQRS"], ["8", "TUV"], ["9", "WXYZ"], ["*", ""], ["0", ""], ["#", ""]];
  const fn = [["headset", "mute"], ["message", "transfer"], ["redial", "conference"]];

  return (
    <div className="select-none">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label={`${model} line keys, page ${page + 1} of ${pages}`}>
        <defs>
          <linearGradient id="t54-body" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#35373c" />
            <stop offset="1" stopColor={BODY} />
          </linearGradient>
          <linearGradient id="t54-module" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#2a2b2f" />
            <stop offset="1" stopColor="#1c1d20" />
          </linearGradient>
          <linearGradient id="t54-screen" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#0c2747" />
            <stop offset="0.55" stopColor="#0a1c33" />
            <stop offset="1" stopColor="#081426" />
          </linearGradient>
          <linearGradient id="t54-handset" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#1d1e21" />
            <stop offset="0.45" stopColor="#34363b" />
            <stop offset="1" stopColor="#202125" />
          </linearGradient>
          <linearGradient id="t54-trim" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#d4d6da" />
            <stop offset="0.5" stopColor="#9fa3a9" />
            <stop offset="1" stopColor="#c3c6cb" />
          </linearGradient>
        </defs>

        {/* Base, with the silver trim along the front */}
        <rect x={base.x - 6} y={base.y + base.h - 16} width={base.w + 12} height="22" rx="8" fill="url(#t54-trim)" />
        <rect x={base.x} y={base.y} width={base.w} height={base.h - 6} rx="20" fill="url(#t54-body)" stroke={EDGE} strokeWidth="1.5" />

        {/* Neck between the base and the display module */}
        <path d={`M${mod.x + 60} ${mod.y + mod.h - 4} L${mod.x + mod.w - 60} ${mod.y + mod.h - 4} L${mod.x + mod.w - 40} ${base.y + 10} L${mod.x + 40} ${base.y + 10} Z`} fill="#1a1b1e" />

        {/* Display module */}
        <rect x={mod.x} y={mod.y} width={mod.w} height={mod.h} rx="14" fill="url(#t54-module)" stroke={EDGE} strokeWidth="1.5" />
        <text x={mod.x + mod.w / 2} y={mod.y + 25} textAnchor="middle" fontSize="16" fontWeight="700" fill="#eef0f3" fontFamily={FONT} letterSpacing="0.2">Yealink</text>
        <rect x={scr.x - 4} y={scr.y - 4} width={scr.w + 8} height={scr.h + 8} rx="3" fill="#0b0c0e" />
        <rect x={scr.x} y={scr.y} width={scr.w} height={scr.h} rx="1.5" fill="url(#t54-screen)" />

        {/* Status bar */}
        <rect x={scr.x} y={scr.y} width={scr.w} height={bar} fill="#000" opacity="0.3" />
        <text x={scr.x + 6} y={scr.y + 10.5} fontSize="8" fill="#e2e8f0" fontFamily={FONT}>10:42 AM</text>
        <text x={scr.x + scr.w - 6} y={scr.y + 10.5} fontSize="8" textAnchor="end" fill="#e2e8f0" fontFamily={FONT}>Fri, Dec 4</text>
        <g transform={`translate(${mid}, ${scr.y + 10.5})`} stroke="#e2e8f0" strokeWidth="1.1" fill="none" strokeLinecap="round">
          <path d="M-5 -3.5 Q0 -7.5 5 -3.5" /><path d="M-3 -1.2 Q0 -3.8 3 -1.2" />
          <circle cx="0" cy="1" r="0.8" fill="#e2e8f0" stroke="none" />
        </g>

        {Array.from({ length: per }, (_, i) => {
          const { n, left, cy } = slot(i);
          if (paged && i === per - 1) {
            // The Page key: pressing it turns to the next page.
            const next = ((page + 1) % pages) * perPage;
            const kx = mod.x + mod.w - 12 - 26;
            return (
              <g key={i} onClick={() => onSelect(next)} className="cursor-pointer">
                <rect x={kx} y={cy - 4.5} width="26" height="9" rx="4.5" fill={DARK_KEY} stroke={DARK_KEY_EDGE} strokeWidth="1" />
                <g transform={`translate(${scr.x + scr.w - 9}, ${cy})`} fill="none" stroke="#cbd5e1" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="-4" y="-4.5" width="8" height="9" rx="1.2" /><path d="M-1.8 -1.5 H1.8 M-1.8 1 H1.8" />
                </g>
                <text x={scr.x + scr.w - 18} y={cy + 3.6} textAnchor="end" fontSize="10" fill="#cbd5e1" fontFamily={FONT}>Page {page + 1}/{pages}</text>
              </g>
            );
          }
          const k = keys[n];
          const exists = n < keys.length;
          const on = selected === n;
          const tone = k ? KIND_TONE[k.kind] ?? "#94a3b8" : "transparent";
          const glyph = k ? KIND_GLYPH[k.kind] ?? "" : "";
          const kx = left ? mod.x + 12 : mod.x + mod.w - 12 - 26;   // physical key
          const ix = left ? scr.x + 9 : scr.x + scr.w - 9;          // icon on screen
          const tx = left ? scr.x + 18 : scr.x + scr.w - 18;        // label on screen
          const label = k?.label ?? "";
          return (
            <g key={i} onClick={() => exists && onSelect(n)} className={exists ? "cursor-pointer" : undefined}>
              {on && <rect x={left ? scr.x + 2 : mid + 1.5} y={cy - rowH / 2 + 2} width={scr.w / 2 - 3.5} height={rowH - 4} rx="3" fill={BRAND} />}
              {/* Physical line key: a slim bar beside the screen */}
              <rect x={kx} y={cy - 4.5} width="26" height="9" rx="4.5"
                fill={on ? BRAND : DARK_KEY} stroke={on ? BRAND : DARK_KEY_EDGE} strokeWidth="1" />
              {k && <circle cx={left ? kx + 5 : kx + 21} cy={cy} r="1.7" fill={on ? "#fff" : tone} />}
              {k && (
                <>
                  {k.kind === "blf"
                    ? <g transform={`translate(${ix}, ${cy})`} fill={on ? "#fff" : tone}><circle cx="0" cy="-2.1" r="2.1" /><path d="M-3.8 4 Q0 -1.3 3.8 4 Z" /></g>
                    : (
                      <>
                        <rect x={ix - 4.5} y={cy - 4.5} width="9" height="9" rx="2" fill={on ? "#fff" : tone} />
                        <text x={ix} y={cy + 2.7} textAnchor="middle" fontSize="6.5" fontWeight="700" fill={on ? BRAND : "#0b1a2e"} fontFamily={FONT}>{glyph}</text>
                      </>
                    )}
                  <text x={tx} y={cy + 3.6} textAnchor={left ? "start" : "end"} fontSize="10.5" fontWeight={on ? 700 : 500} fill="#fff" fontFamily={FONT}>
                    {label.length > 19 ? `${label.slice(0, 18)}…` : label}
                  </text>
                </>
              )}
              {exists && !k && on && (
                <text x={tx} y={cy + 3.6} textAnchor={left ? "start" : "end"} fontSize="10" fill="#dbeafe" fontFamily={FONT}>Empty</text>
              )}
            </g>
          );
        })}

        {/* Page dots and soft-key labels */}
        {pages > 1 && Array.from({ length: pages }, (_, p) => (
          <circle key={p} cx={mid - (pages - 1) * 5 + p * 10} cy={scr.y + scr.h - soft - 5} r="2.1" fill={p === page ? "#fff" : "#475569"} />
        ))}
        <rect x={scr.x} y={scr.y + scr.h - soft} width={scr.w} height={soft} fill="#000" opacity="0.34" />
        {["History", "Directory", "DND", "Menu"].map((s, i) => (
          <text key={s} x={scr.x + scr.w * (i + 0.5) / 4} y={scr.y + scr.h - 5.5} textAnchor="middle" fontSize="8.5" fill="#e2e8f0" fontFamily={FONT}>{s}</text>
        ))}
        {/* Soft keys under the screen */}
        {[0, 1, 2, 3].map((i) => (
          <rect key={i} x={scr.x + scr.w * (i + 0.5) / 4 - 17} y={scr.y + scr.h + 14} width="34" height="8" rx="4" fill="#8d9198" />
        ))}

        {/* Handset, with its coiled cord */}
        <path d="M58 446 C44 452 30 456 30 466 C30 474 46 474 46 466 C46 458 30 460 28 470 C26 480 42 482 42 474 C42 466 26 468 24 478 C22 488 38 490 38 482" fill="none" stroke="#1e1f22" strokeWidth="5" strokeLinecap="round" />
        <rect x="22" y="22" width="112" height="430" rx="34" fill="url(#t54-handset)" stroke={EDGE} strokeWidth="1.5" />
        <rect x="40" y="40" width="76" height="70" rx="26" fill="#1b1c1f" opacity="0.7" />
        <text x="44" y="412" fontSize="15" fontWeight="800" fill="#f3f4f6" fontFamily={FONT} fontStyle="italic">HD</text>
        <g transform="translate(70, 402)" stroke="#f3f4f6" strokeWidth="1.1" strokeLinecap="round">
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <line key={a} x1="0" y1="0" x2={Math.cos((a * Math.PI) / 180) * 4} y2={Math.sin((a * Math.PI) / 180) * 4} />)}
        </g>

        {/* Navigation cluster, cancel and volume, left of the base */}
        <circle cx="188" cy="300" r="25" fill={DARK_KEY} stroke={DARK_KEY_EDGE} strokeWidth="1.2" />
        <circle cx="188" cy="300" r="10.5" fill={LIGHT_KEY} />
        <text x="188" y="303.2" textAnchor="middle" fontSize="8" fontWeight="700" fill="#2b2d31" fontFamily={FONT}>OK</text>
        {[[0, -18, 0], [18, 0, 90], [0, 18, 180], [-18, 0, 270]].map(([dx, dy, r], i) => (
          <path key={i} d="M-3 1.6 L0 -2 L3 1.6 Z" fill={ICON} transform={`translate(${188 + dx}, ${300 + dy}) rotate(${r})`} />
        ))}
        <circle cx="188" cy="348" r="10" fill={DARK_KEY} stroke={DARK_KEY_EDGE} strokeWidth="1" />
        <path d="M184.5 344.5 L191.5 351.5 M191.5 344.5 L184.5 351.5" stroke={ICON} strokeWidth="1.5" strokeLinecap="round" />
        <rect x="150" y="398" width="82" height="16" rx="8" fill={DARK_KEY} stroke={DARK_KEY_EDGE} strokeWidth="1" />
        <text x="160" y="409.5" fontSize="11" fill={ICON} fontFamily={FONT}>−</text>
        <path d="M172 410 L208 403 L208 410 Z" fill="#9aa0a8" />
        <text x="222" y="409.5" textAnchor="middle" fontSize="11" fill={ICON} fontFamily={FONT}>+</text>

        {/* Dial pad: light keys */}
        {dial.map(([d, l], i) => {
          const x = 248 + (i % 3) * 44, y = 272 + Math.floor(i / 3) * 34;
          return (
            <g key={d}>
              <rect x={x} y={y} width="36" height="24" rx="5" fill={LIGHT_KEY} stroke="#b9bcc2" strokeWidth="0.8" />
              <text x={l ? x + 12 : x + 18} y={y + 16.5} textAnchor="middle" fontSize="12" fontWeight="600" fill="#26282c" fontFamily={FONT}>{d}</text>
              {l && <text x={x + 26} y={y + 16} textAnchor="middle" fontSize="5.5" fill="#5b5f66" fontFamily={FONT}>{l}</text>}
            </g>
          );
        })}

        {/* Function keys, then the speaker key */}
        {fn.map((row, r) => row.map((f, c) => {
          const x = 400 + c * 46, y = 272 + r * 34;
          return (
            <g key={f}>
              <rect x={x} y={y} width="38" height="24" rx="6" fill={DARK_KEY} stroke={DARK_KEY_EDGE} strokeWidth="1" />
              <g transform={`translate(${x + 19}, ${y + 12})`}><FnIcon kind={f} /></g>
            </g>
          );
        }))}
        <rect x="400" y="374" width="84" height="24" rx="6" fill={DARK_KEY} stroke={DARK_KEY_EDGE} strokeWidth="1" />
        <g transform="translate(442, 386)"><FnIcon kind="speaker" /></g>
      </svg>
      <p className="text-center text-[12px] text-fg-subtle -mt-0.5">
        {model.replace(/^Yealink\s+/i, "Yealink ")}{pages > 1 ? ` · page ${page + 1} of ${pages}` : ""}
      </p>
    </div>
  );
}
