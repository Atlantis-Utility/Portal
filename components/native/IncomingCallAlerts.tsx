"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronDown, MessageSquare, Phone, PhoneIncoming, X, History } from "lucide-react";
import { desktop } from "@/lib/desktop-app";
import { isNativeApp } from "@/lib/native-app";
import { callAlertsOn } from "@/lib/call-alerts";
import { formatPhone } from "@/lib/utils";
import { usePhone } from "@/components/phone/PhoneProvider";

/** Calls ring for ~20-30 s, so they're checked often (live calls are cached 4 s). */
const POLL_MS = 4_000;

interface Ringing { id: string; number: string; name: string }
interface Active { id: string; state: string; direction: "in" | "out"; number: string; name: string; answeredAt: number | null }

const who = (name: string, number: string) => ({
  title: name && name !== number ? name : number ? formatPhone(number) : "Unknown caller",
  sub: name && name !== number && number ? formatPhone(number) : "",
});

function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0"), ss = String(sec).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/**
 * Calls on the person's own extension, rung or picked up on any of their
 * phones (desk phone, mobile app), seen through the live calls:
 *  - an alert while the portal isn't in front (another tab or window, or the
 *    desktop app in the tray), switched in Settings → Notifications;
 *  - a small call box in the corner of the portal: "Incoming call" while it
 *    rings, then "On a call" with a timer once it's answered.
 * The portal can't answer these itself: the phone system doesn't deliver
 * incoming calls to the browser (see app/api/phone/ringing).
 */
export default function IncomingCallAlerts({ email }: { email: string | null }) {
  const router = useRouter();
  const phone = usePhone();
  const [ringing, setRinging] = useState<Ringing[]>([]);
  const [active, setActive] = useState<Active[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [small, setSmall] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // When each call was first seen answered, for the timer if the phone
  // system's answer time is missing or looks wrong.
  const [firstSeen, setFirstSeen] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!email) return;
    const app = desktop();
    let alive = true;
    const shown = new Set<string>();
    const check = async () => {
      try {
        const res = await fetch("/api/phone/ringing", { cache: "no-store" });
        if (!res.ok || !alive) return;
        const data = (await res.json()) as { calls?: Ringing[]; active?: Active[] };
        const ring = data.calls ?? [];
        const on = data.active ?? [];
        const t = Date.now();
        setFirstSeen((f) => {
          const fresh = on.filter((c) => !(c.id in f));
          return fresh.length ? { ...f, ...Object.fromEntries(fresh.map((c) => [c.id, t])) } : f;
        });
        setRinging(ring);
        setActive(on);
        setNow(t);

        // Alerts, only while the portal isn't the thing being looked at.
        const away = document.hidden || !document.hasFocus();
        const canWeb = typeof Notification !== "undefined" && Notification.permission === "granted";
        for (const c of ring) {
          if (shown.has(c.id)) continue;
          shown.add(c.id);
          if (!away || !callAlertsOn(email) || isNativeApp() || (!app && !canWeb)) continue;
          const { title, sub } = who(c.name, c.number);
          const body = [title, sub].filter(Boolean).join(" · ");
          if (app) app.notify({ title: "Incoming call", body, url: "/inbox", tag: `call:${c.id}` });
          else {
            const note = new Notification("Incoming call", { body, tag: `call:${c.id}` });
            note.onclick = () => { window.focus(); note.close(); };
          }
        }
      } catch {
        // A missed check just waits for the next one.
      }
    };
    void check();
    const poll = setInterval(check, POLL_MS);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { alive = false; clearInterval(poll); clearInterval(tick); };
  }, [email, router]);

  // The portal phone shows its own calls.
  if (!email || phone?.call) return null;

  const ring = ringing.find((c) => !dismissed.has(c.id));
  const call = active.find((c) => !dismissed.has(c.id));
  if (!ring && !call) return null;

  const dismiss = (id: string) => setDismissed((d) => new Set(d).add(id));
  const base = "safe-bottom fixed right-5 bottom-[5.25rem] z-[240] w-[min(20rem,calc(100vw-2.5rem))] rounded-2xl border border-line bg-surface shadow-xl overflow-hidden";

  if (ring) {
    const { title, sub } = who(ring.name, ring.number);
    return (
      <div role="status" aria-live="assertive" className={base}>
        <div className="flex items-start gap-3 p-4">
          <span className="relative w-11 h-11 shrink-0">
            <span className="absolute inset-0 rounded-full bg-tint-green animate-ping opacity-60" />
            <span className="relative w-11 h-11 rounded-full bg-tint-green text-ink-green flex items-center justify-center"><PhoneIncoming className="w-5 h-5" /></span>
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[11.5px] font-semibold text-ink-green">Incoming call</p>
            <p className="font-display text-[16px] font-bold text-fg leading-tight truncate">{title}</p>
            {sub && <p className="text-[12.5px] text-fg-muted tabular-nums">{sub}</p>}
          </div>
          <button type="button" onClick={() => dismiss(ring.id)} className="btn btn-ghost btn-icon btn-sm -mr-1 -mt-1" aria-label="Hide" data-tip="Hide">
            <X />
          </button>
        </div>
        <div className="flex items-center gap-2 border-t border-line bg-surface-2 px-4 py-2.5">
          <p className="text-[12px] text-fg-muted flex-1 min-w-0">Answer on your desk phone or mobile app.</p>
          {ring.number && (
            <Link href={`/messages?to=${encodeURIComponent(ring.number)}`} className="btn btn-secondary btn-sm" data-tip="Send a text instead">
              <MessageSquare /> Text
            </Link>
          )}
        </div>
      </div>
    );
  }

  const c = call!;
  const { title, sub } = who(c.name, c.number);
  const plausible = c.answeredAt && c.answeredAt <= now && now - c.answeredAt < 6 * 3600_000;
  const since = plausible ? c.answeredAt! : firstSeen[c.id] ?? now;
  const held = c.state === "held" || c.state === "parked";

  if (small) {
    return (
      <button
        type="button"
        onClick={() => setSmall(false)}
        className="safe-bottom fixed right-5 bottom-[5.25rem] z-[240] flex items-center gap-2 rounded-full border border-line bg-surface shadow-lg pl-3 pr-4 py-2 hover:bg-surface-2 transition-colors"
        data-tip="Show call"
      >
        <span className={`w-2 h-2 rounded-full ${held ? "bg-ink-amber" : "bg-ink-green animate-pulse"}`} />
        <span className="text-[13px] font-semibold text-fg max-w-[10rem] truncate">{title}</span>
        <span className="text-[12.5px] text-fg-muted tabular-nums">{clock(now - since)}</span>
      </button>
    );
  }

  return (
    <div role="status" className={base}>
      <div className="flex items-start gap-3 p-4">
        <span className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 ${held ? "bg-tint-amber text-ink-amber" : "bg-tint-green text-ink-green"}`}>
          <Phone className="w-5 h-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className={`flex items-center gap-1.5 text-[11.5px] font-semibold ${held ? "text-ink-amber" : "text-ink-green"}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${held ? "bg-ink-amber" : "bg-ink-green animate-pulse"}`} />
            {held ? "On hold" : "On a call"} · <span className="tabular-nums">{clock(now - since)}</span>
          </p>
          <p className="font-display text-[16px] font-bold text-fg leading-tight truncate">{title}</p>
          {sub && <p className="text-[12.5px] text-fg-muted tabular-nums">{sub}</p>}
        </div>
        <button type="button" onClick={() => setSmall(true)} className="btn btn-ghost btn-icon btn-sm -mr-1 -mt-1" aria-label="Make smaller" data-tip="Make smaller">
          <ChevronDown />
        </button>
      </div>
      <div className="flex items-center gap-2 border-t border-line bg-surface-2 px-4 py-2.5">
        <p className="text-[12px] text-fg-muted flex-1 min-w-0 truncate">{c.direction === "out" ? "Outgoing call" : "Incoming call"} on your phone</p>
        {c.number && (
          <Link href={`/messages?to=${encodeURIComponent(c.number)}`} className="btn btn-ghost btn-icon btn-sm" aria-label="Text this number" data-tip="Text this number">
            <MessageSquare />
          </Link>
        )}
        <Link href="/inbox" className="btn btn-ghost btn-icon btn-sm" aria-label="Activity" data-tip="Open Activity">
          <History />
        </Link>
        <button type="button" onClick={() => dismiss(c.id)} className="btn btn-ghost btn-icon btn-sm" aria-label="Hide" data-tip="Hide">
          <X />
        </button>
      </div>
    </div>
  );
}
