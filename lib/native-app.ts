"use client";

/**
 * The portal running inside the Atlantis Portal app (mobile/). The app
 * loads the live site and Capacitor adds `window.Capacitor` before any page
 * script runs; its plugins are reached through `Capacitor.Plugins`, so the
 * portal needs no app code of its own.
 */

export interface Removable { remove: () => void | Promise<void> }

interface PushPlugin {
  checkPermissions(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  addListener(event: "registration", cb: (t: { value: string }) => void): Promise<Removable>;
  addListener(event: "registrationError", cb: (e: { error: string }) => void): Promise<Removable>;
  addListener(event: "pushNotificationActionPerformed", cb: (a: { notification: { data?: Record<string, unknown> } }) => void): Promise<Removable>;
}

interface AppPlugin {
  addListener(event: "backButton", cb: (e: { canGoBack: boolean }) => void): Promise<Removable>;
  addListener(event: "appUrlOpen", cb: (e: { url: string }) => void): Promise<Removable>;
  exitApp(): Promise<void>;
  getInfo?(): Promise<{ version: string; build: string }>;
}

interface BrowserPlugin {
  open(o: { url: string; presentationStyle?: "fullscreen" | "popover" }): Promise<void>;
  close(): Promise<void>;
}

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: { PushNotifications?: PushPlugin; App?: AppPlugin; Browser?: BrowserPlugin };
}

function cap(): CapacitorGlobal | null {
  if (typeof window === "undefined") return null;
  const c = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  return c?.isNativePlatform?.() ? c : null;
}

export const isNativeApp = () => !!cap();
export const nativePlatform = (): "android" | "ios" | null => {
  const p = cap()?.getPlatform?.();
  return p === "android" || p === "ios" ? p : null;
};
export const nativePlugins = () => cap()?.Plugins ?? {};

/**
 * Android builds made without the Firebase settings can't register for
 * notifications (registering would crash the app), so the app says in its
 * user agent whether it can: "AtlantisPortalApp/<version> push-on".
 */
export const nativePushAvailable = () =>
  nativePlatform() === "ios" || (typeof navigator !== "undefined" && /AtlantisPortalApp\/\S+ push-on/.test(navigator.userAgent));

const TOKEN_KEY = "push.token";

/** On sign-out: this phone stops getting the person's notifications. */
export async function forgetPushToken(): Promise<void> {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    if (!token) return;
    localStorage.removeItem(TOKEN_KEY);
    await fetch("/api/push/devices", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
  } catch {
    // Signing out must never wait on this.
  }
}

export function rememberPushToken(token: string) {
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* private mode */ }
}

/** The app's own link scheme: the portal hands sign-in back to the app with it. */
export const APP_SCHEME = "com.atlantisutility.portal";

/**
 * Google refuses to sign anyone in inside an app's embedded web page, and
 * Microsoft works better outside one too, so in the app those sign-ins open
 * in the phone's own browser. The callback there (?app=1) hands the code
 * back through APP_SCHEME, and NativeAuthReturn finishes in the app.
 * Returns false outside the app, where the caller does the normal redirect.
 */
export async function openSignInInBrowser(url: string): Promise<boolean> {
  const browser = nativePlugins().Browser;
  if (!browser) return false;
  await browser.open({ url, presentationStyle: "popover" });
  return true;
}
