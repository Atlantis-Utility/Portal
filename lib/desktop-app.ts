"use client";

/**
 * The portal running inside the Atlantis Portal desktop app (desktop/).
 * The app loads the live site and its preload script adds
 * `window.atlantisDesktop` before any page script runs, so the portal needs
 * no desktop code of its own beyond calling it.
 */

export type DesktopCommand =
  | { type: "navigate"; path: string }
  | { type: "dial"; number: string }
  | { type: "text"; number: string };

interface DesktopBridgeApi {
  version: string;
  platform: string;
  setBadge(count: number): void;
  notify(n: { title: string; body: string; url?: string; tag?: string }): void;
  openExternal(url: string): void;
  onCommand(cb: (c: DesktopCommand) => void): () => void;
}

export function desktop(): DesktopBridgeApi | null {
  if (typeof window === "undefined") return null;
  return (window as unknown as { atlantisDesktop?: DesktopBridgeApi }).atlantisDesktop ?? null;
}

export const isDesktopApp = () => !!desktop();

/** The desktop app's own link scheme: sign-in in the computer's browser hands back with it. */
export const DESKTOP_SCHEME = "atlantisportal";
