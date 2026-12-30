"use client";

import { useSyncExternalStore } from "react";

/**
 * Alerts on/off, per person and per device (desktop app or browser), in
 * Settings → Notifications: incoming calls and new texts. On by default; the
 * browser also needs notification permission, asked for when one is turned
 * on there.
 */

export type AlertKind = "call" | "text";

const EVENT = "portal-call-alerts";
const key = (kind: AlertKind, email: string) => `${kind === "call" ? "callAlerts" : "textAlerts"}:${email.toLowerCase()}`;

function isOn(kind: AlertKind, email: string | null | undefined): boolean {
  if (!email || typeof window === "undefined") return false;
  try { return localStorage.getItem(key(kind, email)) !== "off"; } catch { return true; }
}

function setOn(kind: AlertKind, email: string, on: boolean) {
  try { localStorage.setItem(key(kind, email), on ? "on" : "off"); } catch { /* private mode */ }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(fn: () => void) {
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", fn);
  return () => { window.removeEventListener(EVENT, fn); window.removeEventListener("storage", fn); };
}

export const callAlertsOn = (email: string | null | undefined) => isOn("call", email);
export const setCallAlerts = (email: string, on: boolean) => setOn("call", email, on);
export const textAlertsOn = (email: string | null | undefined) => isOn("text", email);
export const setTextAlerts = (email: string, on: boolean) => setOn("text", email, on);

export function useCallAlerts(email: string | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => isOn("call", email), () => false);
}

export function useTextAlerts(email: string | null | undefined): boolean {
  return useSyncExternalStore(subscribe, () => isOn("text", email), () => false);
}
