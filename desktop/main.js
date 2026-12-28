// Atlantis Portal for Windows and Mac: the live portal in a desktop window.
// Every portal release reaches the app on its own; this file only adds what a
// browser tab can't do: a tray icon, notifications while the window is
// hidden, the unread badge, tel:/sms: links and launch at login.
const { app, BrowserWindow, Menu, Notification, Tray, ipcMain, nativeImage, session, shell } = require("electron");
const path = require("node:path");

const PORTAL = (process.env.ATLANTIS_PORTAL_URL || "https://portal.atlantisutility.com").replace(/\/+$/, "");
const PORTAL_ORIGIN = new URL(PORTAL).origin;
const SCHEME = "atlantisportal";
// Sign-in pages that may open inside the window (Microsoft's, Supabase's).
const SIGN_IN_HOSTS = [/^login\.microsoftonline\.com$/, /^login\.live\.com$/, /\.supabase\.co$/];

let win = null;
let tray = null;
let quitting = false;
let pendingLink = null;

if (process.platform === "win32") app.setAppUserModelId("com.atlantisutility.portal.desktop");

// Testing beside an installed copy: its own profile, so it isn't the same app.
if (process.env.ATLANTIS_DESKTOP_PROFILE) app.setPath("userData", process.env.ATLANTIS_DESKTOP_PROFILE);

// One window only: a second launch (or a tel: link) goes to the running app.
const firstInstance = app.requestSingleInstanceLock();
if (!firstInstance) {
  app.quit();
} else {
  app.on("second-instance", (_e, argv) => {
    const link = argv.find((a) => /^(atlantisportal|tel|sms):/i.test(a));
    if (link) handleLink(link);
    else showWindow();
  });
}

// The app's own scheme (sign-in hand-back). Only an installed copy claims it,
// so test runs never take over the computer's links.
function registerSchemes() {
  if (app.isPackaged) app.setAsDefaultProtocolClient(SCHEME);
}

// tel: and sms: links only when the person asks for it (tray menu): they
// belong to whatever calling app the computer already uses.
const PHONE_SCHEMES = ["tel", "sms"];
function handlesPhoneLinks() {
  return PHONE_SCHEMES.every((s) => app.isDefaultProtocolClient(s));
}
function setPhoneLinks(on) {
  if (!app.isPackaged) return;
  for (const s of PHONE_SCHEMES) {
    if (on) app.setAsDefaultProtocolClient(s);
    else app.removeAsDefaultProtocolClient(s);
  }
}

app.on("open-url", (e, url) => { e.preventDefault(); handleLink(url); });

function isPortal(url) {
  try { return new URL(url).origin === PORTAL_ORIGIN; } catch { return false; }
}
function isSignIn(url) {
  try { const h = new URL(url).hostname; return SIGN_IN_HOSTS.some((r) => r.test(h)); } catch { return false; }
}

function send(command) {
  if (!win) return;
  win.webContents.send("desktop:command", command);
}

function handleLink(raw) {
  if (!win) { pendingLink = raw; return; }
  showWindow();
  let url;
  try { url = new URL(raw); } catch { return; }
  const scheme = url.protocol.replace(":", "").toLowerCase();
  if (scheme === SCHEME) {
    // atlantisportal://auth/callback?code=… : finish signing in where it started.
    if (url.hostname === "auth") { win.loadURL(`${PORTAL}/auth/callback${url.search}`); return; }
    const p = url.searchParams.get("path");
    if (p && p.startsWith("/")) send({ type: "navigate", path: p });
    return;
  }
  const number = decodeURIComponent(url.pathname || "").replace(/[^\d+]/g, "").replace(/^\+/, "");
  if (!number) return;
  send({ type: scheme === "sms" ? "text" : "dial", number });
}

function showWindow() {
  if (!win) { createWindow(); return; }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "Atlantis Portal",
    backgroundColor: "#faf8f5",
    icon: path.join(__dirname, "build", "icon.png"),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      sandbox: true,
      // Keep checking for texts and calls while the window is hidden in the tray.
      backgroundThrottling: false,
      spellcheck: true,
    },
  });
  win.webContents.setUserAgent(`${win.webContents.getUserAgent()} AtlantisPortalDesktop/${app.getVersion()}`);

  win.once("ready-to-show", () => win.show());

  // Closing hides to the tray, so notifications keep coming; Quit is in the tray menu.
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
  });

  // The portal and its sign-in pages stay in the window; anything else opens in the browser.
  win.webContents.on("will-navigate", (e, url) => {
    if (isPortal(url) || isSignIn(url) || url.startsWith("file:")) return;
    e.preventDefault();
    void shell.openExternal(url);
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isPortal(url)) {
      return { action: "allow", overrideBrowserWindowOptions: { autoHideMenuBar: true, icon: path.join(__dirname, "build", "icon.png") } };
    }
    if (/^(https?|mailto):/i.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  // No connection: a friendly page with Try again, not Chromium's error.
  win.webContents.on("did-fail-load", (_e, code, _desc, url, isMainFrame) => {
    if (!isMainFrame || code === -3 || !isPortal(url)) return;
    void win.loadFile(path.join(__dirname, "offline.html"));
  });

  win.webContents.on("did-finish-load", () => {
    if (pendingLink) { const l = pendingLink; pendingLink = null; handleLink(l); }
    offerWayBack();
  });
  win.webContents.on("did-navigate", offerWayBack);

  // The usual ways back: Alt+Left / Alt+Right, and the mouse's side buttons.
  win.webContents.on("before-input-event", (e, input) => {
    if (input.type !== "keyDown" || !input.alt) return;
    const nav = win.webContents.navigationHistory;
    if (input.key === "ArrowLeft" && nav.canGoBack()) { e.preventDefault(); nav.goBack(); }
    if (input.key === "ArrowRight" && nav.canGoForward()) { e.preventDefault(); nav.goForward(); }
  });
  win.on("app-command", (_e, cmd) => {
    const nav = win.webContents.navigationHistory;
    if (cmd === "browser-backward" && nav.canGoBack()) nav.goBack();
    if (cmd === "browser-forward" && nav.canGoForward()) nav.goForward();
  });

  void win.loadURL(PORTAL);
}

// A page that isn't the portal (Microsoft's sign-in, say) has no way back in
// a window without a toolbar, so it gets a "Back to Atlantis Portal" button.
function offerWayBack() {
  if (!win) return;
  const url = win.webContents.getURL();
  if (!url || isPortal(url) || url.startsWith("file:")) return;
  const js = `(() => {
    if (document.getElementById("atlantis-back")) return;
    const b = document.createElement("button");
    b.id = "atlantis-back";
    b.type = "button";
    b.textContent = "\\u2190 Back to Atlantis Portal";
    b.style.cssText = "position:fixed;top:14px;left:14px;z-index:2147483647;padding:9px 16px;border:0;border-radius:999px;" +
      "background:#df3700;color:#fff;font:600 14px 'Segoe UI',-apple-system,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.18)";
    b.onclick = () => { location.href = ${JSON.stringify(PORTAL)}; };
    (document.body || document.documentElement).appendChild(b);
  })();`;
  win.webContents.executeJavaScript(js).catch(() => {});
}

// Microphone (portal phone), camera (fax photos), notifications and the
// clipboard for the portal only; nothing for any other page.
function setPermissions() {
  const allowed = new Set(["media", "notifications", "clipboard-sanitized-write", "fullscreen", "clipboard-read"]);
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => {
    cb(isPortal(wc.getURL()) && allowed.has(permission));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => {
    return (origin === PORTAL_ORIGIN || (wc && isPortal(wc.getURL()))) && allowed.has(permission);
  });
}

function trayImage() {
  const file = process.platform === "darwin" ? "trayTemplate.png" : "tray.png";
  return nativeImage.createFromPath(path.join(__dirname, "build", file));
}

function buildTrayMenu() {
  const login = app.getLoginItemSettings();
  return Menu.buildFromTemplate([
    { label: "Open Atlantis Portal", click: showWindow },
    { type: "separator" },
    {
      label: "Start when I sign in to my computer",
      type: "checkbox",
      checked: login.openAtLogin,
      click: (item) => { app.setLoginItemSettings({ openAtLogin: item.checked, openAsHidden: true, args: ["--hidden"] }); },
    },
    {
      label: "Open phone and text links here",
      type: "checkbox",
      checked: handlesPhoneLinks(),
      enabled: app.isPackaged,
      click: (item) => { setPhoneLinks(item.checked); tray?.setContextMenu(buildTrayMenu()); },
    },
    { label: "Check for updates", click: () => checkForUpdates(true) },
    { label: `Version ${app.getVersion()}`, enabled: false },
    { type: "separator" },
    { label: "Quit Atlantis Portal", click: () => { quitting = true; app.quit(); } },
  ]);
}

function createTray() {
  tray = new Tray(trayImage());
  tray.setToolTip("Atlantis Portal");
  tray.setContextMenu(buildTrayMenu());
  tray.on("click", showWindow);
}

// The portal asks for these through preload.js.
ipcMain.on("desktop:badge", (_e, { count, overlay }) => {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  if (process.platform === "darwin") app.dock?.setBadge(n ? String(n > 99 ? "99+" : n) : "");
  else app.setBadgeCount(n);
  if (process.platform === "win32" && win) {
    win.setOverlayIcon(n && overlay ? nativeImage.createFromDataURL(overlay) : null, n ? `${n} unread` : "");
  }
  tray?.setToolTip(n ? `Atlantis Portal: ${n} unread` : "Atlantis Portal");
});

ipcMain.on("desktop:notify", (_e, n) => {
  if (!Notification.isSupported() || !n || typeof n.title !== "string") return;
  const note = new Notification({
    title: n.title.slice(0, 120),
    body: String(n.body ?? "").slice(0, 240),
    icon: path.join(__dirname, "build", "icon.png"),
    silent: false,
  });
  note.on("click", () => {
    showWindow();
    if (typeof n.url === "string" && n.url.startsWith("/")) send({ type: "navigate", path: n.url });
  });
  note.show();
});

ipcMain.on("desktop:open-external", (_e, url) => {
  if (typeof url === "string" && /^https:\/\//i.test(url)) void shell.openExternal(url);
});

ipcMain.on("desktop:info", (e) => { e.returnValue = { version: app.getVersion(), platform: process.platform }; });

ipcMain.on("desktop:retry", () => { if (win) void win.loadURL(PORTAL); });

// Updates to the app itself (rare: portal changes need none). Downloaded in
// the background and installed the next time the app starts.
let updater = null;
function checkForUpdates(byHand) {
  if (!app.isPackaged) return;
  try {
    if (!updater) {
      updater = require("electron-updater").autoUpdater;
      updater.autoInstallOnAppQuit = true;
    }
    const p = byHand ? updater.checkForUpdatesAndNotify() : updater.checkForUpdates();
    Promise.resolve(p).catch((err) => console.error("[updates]", err?.message ?? err));
  } catch (err) {
    console.error("[updates]", err?.message ?? err);
  }
}

app.whenReady().then(() => {
  if (!firstInstance) return;
  registerSchemes();
  setPermissions();
  Menu.setApplicationMenu(process.platform === "darwin" ? Menu.buildFromTemplate([
    { role: "appMenu" }, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" },
  ]) : null);
  createWindow();
  createTray();
  const startLink = process.argv.find((a) => /^(atlantisportal|tel|sms):/i.test(a));
  if (startLink) pendingLink = startLink;
  if (process.argv.includes("--hidden") || app.getLoginItemSettings().wasOpenedAsHidden) win.once("ready-to-show", () => win.hide());
  checkForUpdates(false);
  setInterval(() => checkForUpdates(false), 6 * 60 * 60 * 1000);
});

app.on("activate", showWindow);
app.on("before-quit", () => { quitting = true; });
app.on("window-all-closed", () => { /* stays in the tray */ });
