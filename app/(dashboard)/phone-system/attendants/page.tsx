"use client";

import { useState } from "react";
import { RefreshCw, Network, ChevronRight, Info, Hash } from "lucide-react";
import Drawer from "@/components/ui/Drawer";
import AudioPlayer from "@/components/ui/AudioPlayer";
import { usePbx, usePbxData } from "@/components/pbx/PbxProvider";
import { useExtensions } from "@/components/pbx/names";
import { formatPhone } from "@/lib/utils";

/**
 * Phone menus, read-only: RingLogix's API accepts menu changes and doesn't
 * save them (lib/pbx/attendants.ts), so they're changed in RingLogix.
 */

interface Attendant { user: string; name: string; prompt: string; schedules: string[] }
interface MenuKey { key: string; description: string; application: string; to: string; submenu: Menu | null }
interface Menu { keys: MenuKey[]; noKeyPress: string; invalidKey: string; dialByExtension: { three: boolean; four: boolean; five: boolean } }
interface Detail extends Attendant {
  greeting: { script: string; voice: string; seconds: number; source: string; hasAudio: boolean } | null;
  menu: Menu;
}
interface PhoneNumber { number: string; label: string; enabled: boolean; route: { kind: string; to: string } }

const fail = (v: string) => (!v ? "Nothing (waits)" : v === "repeat" ? "Plays the menu again" : v === "hangup" ? "Hangs up" : v.startsWith("option-") ? `Acts as if ${v.slice(7)} was pressed` : v);

export default function PbxAttendantsPage() {
  const { data, error, reload } = usePbxData<{ attendants: Attendant[] }>("/api/pbx/attendants");
  const numbers = usePbxData<{ numbers: PhoneNumber[] }>("/api/pbx/numbers").data?.numbers ?? [];
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-[17px] font-semibold text-fg">Auto attendants</h2>
          <p className="text-[13px] text-fg-muted">The phone menus callers hear: the greeting, and where each key goes.</p>
        </div>
        <button onClick={reload} className="btn btn-secondary btn-icon" aria-label="Refresh" data-tip="Refresh"><RefreshCw /></button>
      </div>
      <p className="flex items-start gap-2 text-[13px] rounded-[12px] px-4 py-3 bg-surface-2 text-fg-muted">
        <Info className="w-4 h-4 mt-0.5 shrink-0 text-fg-subtle" />
        <span>View only for now. RingLogix&apos;s API accepts menu changes but doesn&apos;t save them (tested Dec 2), so menus are still changed in RingLogix&apos;s own portal.</span>
      </p>
      {error && <p className="text-sm rounded-lg px-4 py-3 bg-tint-rose text-ink-rose">{error}</p>}

      <section className="card overflow-hidden">
        {!data && !error && <p className="px-4 py-10 text-center text-sm text-fg-subtle">Loading…</p>}
        {data && data.attendants.length === 0 && <p className="px-4 py-10 text-center text-sm text-fg-muted">No phone menus on this system.</p>}
        <ul className="divide-y divide-line">
          {(data?.attendants ?? []).map((a) => {
            const lines = numbers.filter((n) => n.route.to === a.user);
            return (
              <li key={a.user}>
                <button type="button" onClick={() => setOpen(a.user)} className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-surface-2 transition-colors">
                  <span className="w-9 h-9 rounded-lg flex items-center justify-center bg-tint-violet text-ink-violet shrink-0"><Network className="w-4 h-4" /></span>
                  <span className="w-12 shrink-0 text-sm font-semibold text-fg tabular-nums">{a.user}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-fg truncate">{a.name}</span>
                    <span className="block text-xs text-fg-subtle truncate">
                      {a.schedules.length ? `Schedule: ${a.schedules.join(", ")}` : "No schedule"}
                      {lines.length ? ` · answers ${lines.map((n) => formatPhone(n.number)).join(", ")}` : ""}
                    </span>
                  </span>
                  <ChevronRight className="w-4 h-4 text-fg-subtle shrink-0" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {open && <AttendantDrawer user={open} numbers={numbers} onClose={() => setOpen(null)} />}
    </div>
  );
}

function MenuKeys({ menu, depth = 0 }: { menu: Menu; depth?: number }) {
  const ext = useExtensions();
  const where = (k: MenuKey) =>
    k.submenu ? "Another menu" : /^to-voicemail/.test(k.application) ? `Voicemail ${ext.label(k.to).replace(/^\w+ /, "")}` : k.application === "hangup" ? "Hangs up" : /^to-connection/.test(k.application) ? `Outside: ${k.to}` : ext.label(k.to);
  return (
    <ul className={`divide-y divide-line ${depth ? "border-l-2 border-line ml-4" : ""}`}>
      {menu.keys.length === 0 && <li className="px-4 py-4 text-[13px] text-fg-muted">No keys set: callers only hear the greeting.</li>}
      {menu.keys.map((k) => (
        <li key={k.key} className="px-4 py-2.5">
          <div className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-full flex items-center justify-center bg-surface-2 text-sm font-semibold text-fg tabular-nums shrink-0">{k.key}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-fg">{where(k)}</span>
              {k.description && <span className="block text-xs text-fg-subtle truncate">{k.description}</span>}
            </span>
          </div>
          {k.submenu && <div className="mt-2"><MenuKeys menu={k.submenu} depth={depth + 1} /></div>}
        </li>
      ))}
    </ul>
  );
}

function AttendantDrawer({ user, numbers, onClose }: { user: string; numbers: PhoneNumber[]; onClose: () => void }) {
  const { query } = usePbx();
  const { data, error } = usePbxData<{ attendant: Detail }>(`/api/pbx/attendants/${encodeURIComponent(user)}`);
  const a = data?.attendant;
  const lines = numbers.filter((n) => n.route.to === user);
  return (
    <Drawer open onClose={onClose} width="lg" title={a ? `${a.user} · ${a.name}` : `Menu ${user}`} subtitle={a ? (a.schedules.length ? `Schedule: ${a.schedules.join(", ")}` : "No schedule") : "Loading…"}>
      {error && <p className="text-[13px] rounded-lg px-3 py-2 bg-tint-rose text-ink-rose">{error}</p>}
      {!a && !error && <p className="py-10 text-center text-sm text-fg-subtle">Loading…</p>}
      {a && (
        <div className="space-y-5">
          <section className="space-y-2">
            <h3 className="section-title">Greeting</h3>
            {a.greeting ? (
              <>
                {a.greeting.hasAudio && <AudioPlayer src={`/api/pbx/attendants/${encodeURIComponent(user)}/audio?${query}`} durationHint={a.greeting.seconds} />}
                {a.greeting.script && <p className="text-sm text-fg leading-relaxed rounded-[12px] bg-surface-2 px-4 py-3">&ldquo;{a.greeting.script}&rdquo;</p>}
                <p className="text-xs text-fg-subtle">{a.greeting.source === "tts" ? `Text to speech${a.greeting.voice ? ` (${a.greeting.voice})` : ""}` : "Recorded"}{a.greeting.seconds ? ` · ${a.greeting.seconds}s` : ""}</p>
              </>
            ) : (
              <p className="text-[13px] text-fg-muted">No greeting.</p>
            )}
          </section>

          <section className="space-y-2 pt-4 border-t border-line">
            <h3 className="section-title">Keys</h3>
            <div className="card overflow-hidden"><MenuKeys menu={a.menu} /></div>
            <dl className="grid grid-cols-[10rem_1fr] gap-y-1.5 text-[13px] pt-1">
              <dt className="text-fg-muted">Dial an extension</dt>
              <dd className="text-fg">{[a.menu.dialByExtension.three && "3-digit", a.menu.dialByExtension.four && "4-digit", a.menu.dialByExtension.five && "5-digit"].filter(Boolean).join(", ") || "Not allowed"}</dd>
              <dt className="text-fg-muted">Wrong key</dt><dd className="text-fg">{fail(a.menu.invalidKey)}</dd>
              <dt className="text-fg-muted">No key pressed</dt><dd className="text-fg">{fail(a.menu.noKeyPress)}</dd>
            </dl>
          </section>

          <section className="space-y-2 pt-4 border-t border-line">
            <h3 className="section-title">Numbers that reach it</h3>
            {lines.length ? (
              <ul className="space-y-1">{lines.map((n) => <li key={n.number} className="flex items-center gap-2 text-sm text-fg"><Hash className="w-3.5 h-3.5 text-fg-subtle" />{formatPhone(n.number)}{n.label ? <span className="text-fg-subtle"> · {n.label}</span> : null}</li>)}</ul>
            ) : (
              <p className="text-[13px] text-fg-muted">No number rings this menu directly; it&apos;s reached from another menu, a route or a schedule.</p>
            )}
          </section>
        </div>
      )}
    </Drawer>
  );
}
