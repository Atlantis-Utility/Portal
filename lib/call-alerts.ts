"use client";

import { useSyncExternalStore } from "react";

/**
 * Incoming call alerts on/off, per person and per device (desktop app or
 * browser), in Settings → Notifications. On by default; the browser also
 * needs notification permission, asked for when it's turned on there.
 */

const EVENT = "portal-call-alerts";
const key = (email: string) => `callAlerts:${email.toLowerCase()}`;

export function callAlertsOn(email: string | null | undefined): boolean {
  if (!email || typeof window === "undefined") return false;
  try { return localStorage.getItem(key(email)) !== "off"; } catch { return true; }
}

export function setCallAlerts(email: string, on: boolean) {
  try { localStorage.setItem(key(email), on ? "on" : "off"); } catch { /* private mode */ }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(fn: () => void) {
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", fn);
  return () => { window.removeEventListener(EVENT, fn); window.removeEventListener("storage", fn); };
}

export function useCallAlerts(email: string | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => callAlertsOn(email), () => false);
}
