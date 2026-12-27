"use client";

import { useEffect } from "react";
import { APP_SCHEME, isNativeApp, nativePlugins, type Removable } from "@/lib/native-app";

/**
 * Inside the phone app, on every page (the sign-in page included): when the
 * phone's browser hands a finished Google or Microsoft sign-in back
 * (com.atlantisutility.portal://auth/callback?code=...), close that browser
 * and finish signing in here through the portal's own /auth/callback, where
 * the sign-in started and its code is valid.
 */
export default function NativeAuthReturn() {
  useEffect(() => {
    if (!isNativeApp()) return;
    const { App: app, Browser: browser } = nativePlugins();
    if (!app) return;
    const listener: Promise<Removable> = app.addListener("appUrlOpen", ({ url }) => {
      const prefix = `${APP_SCHEME}://auth/callback`;
      if (!url.startsWith(prefix)) return;
      void browser?.close().catch(() => {});
      const query = url.slice(prefix.length).replace(/^\?/, "");
      window.location.href = `/auth/callback?${query}`;
    });
    return () => { void listener.then((h) => h.remove()).catch(() => {}); };
  }, []);
  return null;
}
