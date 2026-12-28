"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Bell, BellRing, Check, Download, MonitorSmartphone, PhoneCall, Smartphone, Zap } from "lucide-react";
import { AppleLogo, GooglePlayLogo, WindowsLogo } from "@/components/download/BrandLogos";
import DeviceMockups from "@/components/download/DeviceMockups";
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
    { key: "windows" as const, label: "Windows", note: "Windows 10 and 11", Icon: WindowsLogo, build: downloads?.windows ?? null },
    { key: "mac" as const, label: "Mac", note: "macOS 12 or later", Icon: AppleLogo, build: downloads?.mac ?? null },
  ].sort((a, b) => Number(b.key === computer) - Number(a.key === computer));

  return (
    <div>
      <Header title="Get the app" subtitle="Use the portal from your computer or your phone, signed in with the same account." />

      <section className="card overflow-hidden mb-5">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] items-center gap-8 p-6 sm:p-9 bg-gradient-to-br from-brand-tint/70 via-surface to-surface">
          <div className="max-w-xl">
            <span className="badge badge-brand">Desktop · Phone</span>
            <h2 className="font-display text-[28px] sm:text-[34px] leading-[1.1] font-bold tracking-[-0.02em] text-fg mt-4">
              Your portal, on every screen.
            </h2>
            <p className="text-[15px] text-fg-muted leading-relaxed mt-3">
              Texts, calls, voicemails and tasks follow you from your desk to your pocket. Same sign-in, same conversations, updated the moment anything changes.
            </p>
            <ul className="mt-5 grid gap-2">
              {["Notifications the moment a customer texts or calls", "Everything stays in sync with the web portal", "Updates install by themselves"].map((t) => (
                <li key={t} className="flex items-center gap-2.5 text-[14px] text-fg">
                  <span className="w-5 h-5 rounded-full bg-brand text-white flex items-center justify-center shrink-0"><Check className="w-3 h-3" strokeWidth={3} /></span>
                  {t}
                </li>
              ))}
            </ul>
          </div>
          <DeviceMockups />
        </div>
      </section>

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
                      <Icon className={`w-5 h-5 ${key === "mac" ? "text-fg" : ""}`} />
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
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2 gap-3">
              {[
                { kicker: "Download on the", label: "App Store", note: "iPhone and iPad", Logo: AppleLogo },
                { kicker: "Get it on", label: "Google Play", note: "Android phones", Logo: GooglePlayLogo },
              ].map(({ kicker, label, note, Logo }) => (
                <div key={label} className="flex flex-col gap-2">
                  <div className="relative flex items-center gap-3 rounded-[14px] bg-zinc-950 dark:bg-black ring-1 ring-white/10 text-white px-4 py-2.5 opacity-90" aria-disabled>
                    <Logo className="w-7 h-7 shrink-0" />
                    <div className="min-w-0 leading-tight">
                      <p className="text-[10.5px] text-white/75">{kicker}</p>
                      <p className="text-[18px] font-semibold tracking-[-0.01em]">{label}</p>
                    </div>
                  </div>
                  <p className="text-[12.5px] text-fg-muted px-1">{note} · <span className="font-semibold text-ink-amber">Coming soon</span></p>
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
