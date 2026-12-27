# Atlantis Portal app (Android and iPhone)

The live portal (portal.atlantisutility.com) inside a native app, built with
Capacitor. Every portal release reaches the app straight away; a new store
release is only needed when something in this folder changes.

What the app adds to the website:
- **Notifications for new texts** (lib/push-texts.ts, run every minute):
  sent to everyone with the app who may see that conversation. Tapping one
  opens the conversation.
- **Microphone** for the portal phone, **camera** for faxing a photo.
- Android's back button, an icon and splash screen, the offline page in
  `www/offline.html`.

The portal knows it's inside the app from `window.Capacitor`
(lib/native-app.ts, components/native/NativeBridge.tsx); in a browser none of
it runs.

## Building

GitHub Actions (`.github/workflows/mobile.yml`) builds on every change here:
- **Android**: an installable test APK under the run's *Artifacts*.
- **iOS**: a simulator build that proves the project compiles.

Locally: `npm install`, then `npx cap sync`, then `npx cap open android`
(Android Studio) or `npx cap open ios` (Xcode, on a Mac). Icons and splash
screens: `python scripts/make-icons.py`.

## Still to do before the stores

1. **Google Play Console** ($25 once) and **Apple Developer Program**
   ($99/year, a D-U-N-S number for a company account).
2. **Notifications**:
   - Android: a Firebase project with an Android app
     `com.atlantisutility.portal`. Its `google-services.json` goes in the
     GitHub secret `GOOGLE_SERVICES_JSON`; a service account key (JSON) goes
     in the portal's `FIREBASE_SERVICE_ACCOUNT` setting.
   - iPhone: an APNs key (.p8) from the Apple account. Its text goes in
     `APNS_KEY`, plus `APNS_KEY_ID` and `APNS_TEAM_ID`, in the portal's
     settings; and the Push Notifications capability on the App target.
3. **Signing**: an Android upload keystore and an Apple distribution
   certificate, kept as GitHub secrets, so the workflow can build store
   releases (an .aab for Play, an .ipa for TestFlight).
4. **Store listings**: screenshots, description, privacy policy URL, and a
   test login for Apple's reviewers.
