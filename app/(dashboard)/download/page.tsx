"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Apple, Bell, BellRing, Download, Monitor, MonitorSmartphone, PhoneCall, Smartphone, Zap } from "lucide-react";
import Header from "@/components/layout/Header";
import { isDesktopApp } from "@/lib/desktop-app";
import { isNativeApp } from "@/lib/native-app";

/**
 * Get the app: the desktop app for Windows and Mac (desktop/, installers from
 * the public releases repository via /api/desktop/downloads), and the phone
 * app, which isn't in the stores yet.
 */

interface Build { url: string; sizeMb: number }
interface Downloads { version: string | null; windows: Build | null; mac: Build | null }

const noop = () => () => {};

function useComputer(): "windows" | "mac" | null {
  return useSyncExternalStore(noop, () => {
    const ua = navigator.userAgent;
    if (/Windows/i.test(ua)) return "windows";
    if (/Macintosh|Mac OS X/i.test(ua) && !/iPhone|iPad/i.test(ua)) return "mac";
    return null;
  }, () => null);
}

const DESKTOP_FEATURES = [
  { Icon: BellRing, title: "Notifications", text: "New texts, voicemails and missed calls, even with the window closed." },
  { Icon: Bell, title: "Unread count", text: "On the taskbar or dock icon, so nothing waits unseen." },
  { Icon: PhoneCall, title: "Click to call", text: "Phone numbers in your browser and email open the portal phone." },
  { Icon: Zap, title: "Always up to date", text: "The same portal you use now, updated automatically." },
];

export default function DownloadPage() {
  const computer = useComputer();
  const inDesktop = useSyncExternalStore(noop, isDesktopApp, () => false);
  const inPhoneApp = useSyncExternalStore(noop, isNativeApp, () => false);
  const [downloads, setDownloads] = useState<Downloads | null>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/desktop/downloads")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Downloads | null) => { if (alive) setDownloads(d ?? { version: null, windows: null, mac: null }); })
      .catch(() => { if (alive) setDownloads({ version: null, windows: null, mac: null }); });
    return () => { alive = false; };
  }, []);

  const platforms = [
    { key: "windows" as const, label: "Windows", note: "Windows 10 and 11", Icon: Monitor, build: downloads?.windows ?? null },
    { key: "mac" as const, label: "Mac", note: "macOS 12 or later", Icon: Apple, build: downloads?.mac ?? null },
  ].sort((a, b) => Number(b.key === computer) - Number(a.key === computer));

  return (
    <div className="max-w-5xl">
      <Header title="Get the app" subtitle="Use the portal from your computer or your phone, signed in with the same account." />

      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-5">
        {/* Desktop */}
        <section className="card p-6 sm:p-7 flex flex-col gap-6">
          <div className="flex items-start gap-4">
            <span className="w-12 h-12 rounded-[14px] bg-brand-tint text-brand-strong flex items-center justify-center shrink-0">
              <MonitorSmartphone className="w-6 h-6" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-[20px] font-bold tracking-[-0.01em] text-fg">Desktop app</h2>
              <p className="text-[14px] text-fg-muted mt-0.5">
                For Windows and Mac{downloads?.version ? ` · Version ${downloads.version}` : ""}
              </p>
            </div>
          </div>

          {inDesktop ? (
            <div className="rounded-[14px] bg-tint-green text-ink-green px-4 py-3 text-[14px] font-medium">
              You&apos;re using the desktop app. Updates install by themselves when you reopen it.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {platforms.map(({ key, label, note, Icon, build }) => {
                const mine = key === computer;
                return (
                  <div key={key} className={`rounded-[16px] border p-4 flex flex-col gap-3 ${mine ? "border-brand/40 bg-brand-tint/40" : "border-line"}`}>
                    <div className="flex items-center gap-2.5">
                      <Icon className="w-5 h-5 text-fg-muted" strokeWidth={1.8} />
                      <span className="font-display text-[16px] font-bold text-fg">{label}</span>
                      {mine && <span className="badge badge-brand ml-auto">Your computer</span>}
                    </div>
                    <p className="text-[13px] text-fg-muted -mt-1">{note}{build ? ` · ${build.sizeMb} MB` : ""}</p>
                    {downloads === null ? (
                      <span className="btn btn-secondary w-full justify-center opacity-60 pointer-events-none">Checking…</span>
                    ) : build ? (
                      <a href={build.url} className={`btn w-full justify-center ${mine ? "btn-primary" : "btn-secondary"}`}>
                        <Download className="w-4 h-4" /> Download for {label}
                      </a>
                    ) : (
                      <span className="btn btn-secondary w-full justify-center pointer-events-none text-fg-muted" aria-disabled>
                        Coming soon
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-4 border-t border-line pt-5">
            {DESKTOP_FEATURES.map(({ Icon, title, text }) => (
              <li key={title} className="flex gap-3">
                <Icon className="w-[18px] h-[18px] text-brand-strong shrink-0 mt-0.5" strokeWidth={1.9} />
                <div>
                  <p className="text-[14px] font-semibold text-fg">{title}</p>
                  <p className="text-[13px] text-fg-muted leading-snug">{text}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {/* Phone */}
        <section className="card p-6 sm:p-7 flex flex-col gap-6">
          <div className="flex items-start gap-4">
            <span className="w-12 h-12 rounded-[14px] bg-tint-amber text-ink-amber flex items-center justify-center shrink-0">
              <Smartphone className="w-6 h-6" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-[20px] font-bold tracking-[-0.01em] text-fg">Phone app</h2>
              <p className="text-[14px] text-fg-muted mt-0.5">For iPhone and Android</p>
            </div>
            <span className="badge badge-amber ml-auto shrink-0">Coming soon</span>
          </div>

          {inPhoneApp ? (
            <div className="rounded-[14px] bg-tint-green text-ink-green px-4 py-3 text-[14px] font-medium">
              You&apos;re using the phone app.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {[
                { label: "App Store", note: "iPhone and iPad", Icon: Apple },
                { label: "Google Play", note: "Android phones", Icon: Smartphone },
              ].map(({ label, note, Icon }) => (
                <div key={label} className="rounded-[16px] border border-line p-4 flex items-center gap-3">
                  <Icon className="w-5 h-5 text-fg-muted shrink-0" strokeWidth={1.8} />
                  <div className="min-w-0 flex-1">
                    <p className="font-display text-[15px] font-bold text-fg">{label}</p>
                    <p className="text-[13px] text-fg-muted">{note}</p>
                  </div>
                  <span className="text-[13px] font-semibold text-fg-muted">Coming soon</span>
                </div>
              ))}
            </div>
          )}

          <p className="text-[13.5px] text-fg-muted leading-relaxed border-t border-line pt-5">
            Until then, open the portal in your phone&apos;s browser and add it to your home screen. It works the same, with the same sign-in.
          </p>
        </section>
      </div>
    </div>
  );
}
