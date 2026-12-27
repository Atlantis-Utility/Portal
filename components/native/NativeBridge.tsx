"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  isNativeApp, nativePlatform, nativePlugins, nativePushAvailable, rememberPushToken, type Removable,
} from "@/lib/native-app";

/**
 * Inside the Atlantis Portal app only (renders nothing, and does nothing
 * in a browser):
 * - asks once for notifications, and reports this phone to the portal so
 *   new texts reach it (/api/push/devices, lib/push-texts.ts);
 * - opens the right page when a notification is tapped;
 * - Android's back button goes back a page, and leaves the app from the first.
 */
export default function NativeBridge({ signedIn }: { signedIn: boolean }) {
  const router = useRouter();

  useEffect(() => {
    if (!signedIn || !isNativeApp()) return;
    const { PushNotifications: push, App: app } = nativePlugins();
    const listeners: Array<Promise<Removable>> = [];

    if (app) {
      listeners.push(app.addListener("backButton", ({ canGoBack }) => {
        if (canGoBack) window.history.back();
        else void app.exitApp();
      }));
    }

    if (push && nativePushAvailable()) {
      listeners.push(push.addListener("registration", async ({ value }) => {
        rememberPushToken(value);
        const info = await app?.getInfo?.().catch(() => null);
        await fetch("/api/push/devices", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: value, platform: nativePlatform(), appVersion: info ? `${info.version} (${info.build})` : undefined }),
        }).catch(() => {});
      }));
      listeners.push(push.addListener("registrationError", ({ error }) => {
        console.warn("[app] notifications unavailable:", error);
      }));
      listeners.push(push.addListener("pushNotificationActionPerformed", ({ notification }) => {
        const url = notification.data?.url;
        if (typeof url === "string" && url.startsWith("/")) router.push(url);
      }));
      (async () => {
        try {
          let { receive } = await push.checkPermissions();
          if (receive === "prompt" || receive === "prompt-with-rationale") receive = (await push.requestPermissions()).receive;
          if (receive === "granted") await push.register();
        } catch (err) {
          console.warn("[app] notification setup failed:", err);
        }
      })();
    }

    return () => {
      for (const l of listeners) void l.then((h) => h.remove()).catch(() => {});
    };
  }, [signedIn, router]);

  return null;
}
