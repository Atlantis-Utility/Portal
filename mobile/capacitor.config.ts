import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The app is the live portal inside a native shell: every portal release
 * reaches the app without a store update. www/ only holds the page shown
 * when the phone is offline.
 */
// PORTAL_APP_URL points a test build at another portal, e.g. a local copy
// (http://10.0.2.2:3005 from the Android emulator). Store builds leave it unset.
const portalUrl = process.env.PORTAL_APP_URL || "https://portal.atlantisutility.com";
const portalHost = new URL(portalUrl).host;

const config: CapacitorConfig = {
  appId: "com.atlantisutility.portal",
  appName: "Atlantis Portal",
  webDir: "www",
  server: {
    url: portalUrl,
    cleartext: portalUrl.startsWith("http:"),
    errorPath: "offline.html",
    // Sign-in pages that must open inside the app (Microsoft and the
    // portal's own sign-in service), not in the phone's browser.
    allowNavigation: [
      portalHost,
      "login.microsoftonline.com",
      "login.live.com",
      "*.supabase.co",
    ],
  },
  android: {
    backgroundColor: "#faf8f5",
    // Tells the portal it's in the app, and whether this build can take
    // notifications: "push-off" until the cloud build has the Firebase
    // settings (.github/workflows/mobile.yml swaps it to "push-on").
    appendUserAgent: "AtlantisPortalApp/1.0 push-off",
  },
  ios: {
    appendUserAgent: "AtlantisPortalApp/1.0 push-on",
    contentInset: "never",
    backgroundColor: "#faf8f5",
    limitsNavigationsToAppBoundDomains: false,
  },
  plugins: {
    SystemBars: {
      // The portal switches to edge to edge inside the app (app/layout.tsx).
      initialViewportFitValueHint: "cover",
    },
    PushNotifications: {
      presentationOptions: ["badge", "sound", "alert"],
    },
  },
};

export default config;
