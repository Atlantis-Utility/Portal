"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { Search, LayoutGrid, CheckSquare } from "lucide-react";
import { NAV_PAGES } from "@/lib/nav-pages";

// The shortcut badge has to match the platform: the handler below takes either
// modifier, but "⌘" on Windows is both the wrong key and a glyph Geist doesn't
// carry, so it falls back to a symbol font and renders cramped and misaligned.
//
// useSyncExternalStore rather than an effect: it gives a server snapshot
// (non-Mac) distinct from the client one without a hydration warning, and
// without a setState-in-effect.
const subscribeNoop = () => () => {};
const isMacClient = () =>
  /mac|iphone|ipad|ipod/i.test(
    // `||` not `??`: some privacy modes report an empty platform string, which
    // should fall through to the next source rather than count as an answer.
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ||
      navigator.platform ||
      navigator.userAgent ||
      "",
  );

function useIsMac(): boolean {
  return useSyncExternalStore(subscribeNoop, isMacClient, () => false);
}

interface TaskCard {
  id: string;
  type: "task" | "meeting" | "project";
  title: string;
}

interface ResultItem {
  key: string;
  group: "Pages" | "Tasks & Meetings";
  icon: typeof Search;
  label: string;
  sublabel?: string;
  href: string;
}

function readCache<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T[]) : [];
  } catch {
    return [];
  }
}

export default function GlobalSearch({ allowedHrefs }: { allowedHrefs?: string[] }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    function onClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, []);

  // Cmd/Ctrl+K focuses the search box, matching the shortcut users expect from
  // similar command-style search bars elsewhere.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const results = useMemo<ResultItem[]>(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];

    const pages: ResultItem[] = NAV_PAGES
      .filter((p) => !allowedHrefs || allowedHrefs.includes(p.href))
      .filter((p) => p.label.toLowerCase().includes(q))
      .slice(0, 4)
      .map((p) => ({ key: `page:${p.href}`, group: "Pages", icon: LayoutGrid, label: p.label, sublabel: p.section, href: p.href }));

    const tasks: ResultItem[] = readCache<TaskCard>("sc:tasks")
      .filter((t) => t.type !== "project" && t.title?.toLowerCase().includes(q))
      .slice(0, 5)
      .map((t) => ({
        key: `task:${t.id}`,
        group: "Tasks & Meetings",
        icon: CheckSquare,
        label: t.title,
        sublabel: t.type === "meeting" ? "Meeting" : "Task",
        href: `/tasks?task=${t.id}`,
      }));

    return [...pages, ...tasks];
  }, [query, allowedHrefs]);

  function go(item: ResultItem) {
    router.push(item.href);
    setQuery("");
    setOpen(false);
    inputRef.current?.blur();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % results.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      go(results[activeIndex]);
    } else if (e.key === "Escape") {
      setOpen(false);
      inputRef.current?.blur();
    }
  }

  const isMac = useIsMac();

  let lastGroup: string | null = null;

  return (
    <div ref={containerRef} className="relative w-full max-w-sm">
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-fg-subtle" />
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setActiveIndex(0); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          placeholder="Search pages and tasks…"
          className={`w-full h-9 pl-9 rounded-lg border border-line bg-surface-2 text-sm text-fg placeholder:text-fg-subtle hover:border-line-strong focus:outline-none focus:ring-3 focus:ring-brand/15 focus:border-brand focus:bg-surface transition-[border-color,box-shadow,background-color] duration-150 ${isMac ? "pr-14" : "pr-20"}`}
        />
        {/* pointer-events-none so a click on the badge still lands on the input */}
        <kbd
          aria-hidden
          className="hidden lg:flex items-center justify-center gap-1 whitespace-nowrap absolute right-2 top-1/2 -translate-y-1/2 h-5 px-1.5 rounded-md border border-line bg-surface text-fg-subtle font-sans leading-none select-none pointer-events-none"
        >
          <span className={isMac ? "text-[13px]" : "text-[11px] font-medium"}>
            {isMac ? "⌘" : "Ctrl"}
          </span>
          <span className="text-[11px] font-medium">K</span>
        </kbd>
      </div>

      {open && query.trim() && (
        <div className="absolute left-0 right-0 mt-2 bg-surface border border-line rounded-xl shadow-lg z-50 max-h-96 overflow-y-auto">
          {results.length === 0 ? (
            <p className="text-sm text-fg-subtle text-center py-8">No results for &ldquo;{query}&rdquo;</p>
          ) : (
            <div className="p-1">
              {results.map((item, i) => {
                const showHeader = item.group !== lastGroup;
                lastGroup = item.group;
                const Icon = item.icon;
                return (
                  <div key={item.key}>
                    {showHeader && (
                      <p className="px-2.5 pt-2 pb-1 text-xs font-medium text-fg-subtle">
                        {item.group}
                      </p>
                    )}
                    <button
                      onMouseEnter={() => setActiveIndex(i)}
                      onClick={() => go(item)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                        i === activeIndex ? "bg-surface-3" : "hover:bg-surface-3"
                      }`}
                    >
                      <Icon className="w-4 h-4 text-fg-subtle shrink-0" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium text-fg truncate">{item.label}</span>
                        {item.sublabel && (
                          <span className="block text-xs text-fg-subtle truncate">{item.sublabel}</span>
                        )}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
