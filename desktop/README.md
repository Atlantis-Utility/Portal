# Atlantis Portal for Windows and Mac

The live portal in a desktop window (Electron). Every portal release reaches
the app by itself; the app only adds what a browser tab can't do:

- **Notifications** for new texts, voicemails and missed calls, also while the
  window is closed to the tray (`/api/desktop/alerts`, polled every 30 s by
  `components/native/DesktopBridge.tsx`, under the same rules as Messages and
  Activity).
- **Unread badge** on the dock (Mac) or taskbar icon (Windows).
- **Tray icon**: closing the window keeps the app running; Quit is in the tray
  menu, with "Start when I sign in to my computer" (off by default) and
  "Check for updates".
- **Phone links** (tray menu, off by default): `tel:` dials from the portal phone, `sms:` opens a new text.
  Test runs (`npm start`) never register any link scheme.
- **Sign-in**: Microsoft and Google open in the computer's browser, which hands
  back to the app through `atlantisportal://` (`/auth/callback?app=desktop`);
  email and password sign in inside the window.

The portal sees the app through `window.atlantisDesktop` (`preload.js`,
`lib/desktop-app.ts`) and the `AtlantisPortalDesktop/<version>` user agent.

## Run and build

```
npm install
npm start                                   # against the live portal
ATLANTIS_PORTAL_URL=http://localhost:3005 npm start   # against a local portal
npm run dist:win                            # Windows installer in dist/ (on Windows)
npm run dist:mac                            # Mac disk image (on a Mac)
npm run icons                               # icons from altantis/src/app/icon.png
```

The GitHub workflow "Desktop app" builds both on every change to `desktop/`.

## Before customers can download it

1. **Mac signing**: the Apple Developer account (the same one as the iPhone
   app). Create a *Developer ID Application* certificate, export it as .p12
   and add `CSC_LINK` (base64) and `CSC_KEY_PASSWORD`, plus `APPLE_ID`,
   `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID` for notarizing, as GitHub
   secrets. Without it macOS refuses to open the app.
2. **Windows signing**: Microsoft Trusted Signing (about $10 a month), or an
   OV/EV code-signing certificate. Without it Windows SmartScreen warns
   "Windows protected your PC" before installing.
3. **Downloads and updates** go through the public repository
   `Atlantis-Utility/portal-desktop` (no code, only Releases). To release:
   raise `version` in package.json, push, let the "Desktop app" workflow
   finish, then from a computer with `gh` signed in:

   ```
   gh run download <run-id> --repo Atlantis-Utility/Portal --dir release
   gh release create v<version> release/*/* --repo Atlantis-Utility/portal-desktop --title "Atlantis Portal <version>"
   ```

   The Get the app page picks up the new release within 10 minutes;
   installed apps check every 6 hours and update on restart. Only changes to
   `desktop/` need a release. (With a `RELEASES_TOKEN` secret that can write
   to portal-desktop, running the workflow with "publish" ticked does the same.)
