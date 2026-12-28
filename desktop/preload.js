// What the portal can ask of the desktop app: window.atlantisDesktop
// (lib/desktop-app.ts on the portal side). Only these calls cross over.
const { contextBridge, ipcRenderer } = require("electron");

const listeners = new Set();
const queued = [];

ipcRenderer.on("desktop:command", (_e, command) => {
  if (listeners.size === 0) { queued.push(command); return; }
  for (const cb of listeners) cb(command);
});

// The red count drawn over the taskbar icon on Windows.
function overlay(count) {
  try {
    const c = document.createElement("canvas");
    c.width = 32; c.height = 32;
    const g = c.getContext("2d");
    g.fillStyle = "#df3700";
    g.beginPath(); g.arc(16, 16, 16, 0, Math.PI * 2); g.fill();
    g.fillStyle = "#ffffff";
    g.font = `bold ${count > 9 ? 16 : 20}px "Segoe UI", sans-serif`;
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(count > 99 ? "99+" : String(count), 16, 17);
    return c.toDataURL("image/png");
  } catch {
    return null;
  }
}

const info = ipcRenderer.sendSync("desktop:info") || {};

contextBridge.exposeInMainWorld("atlantisDesktop", {
  version: String(info.version || ""),
  platform: String(info.platform || ""),
  setBadge: (count) => {
    const n = Math.max(0, Math.floor(Number(count) || 0));
    ipcRenderer.send("desktop:badge", { count: n, overlay: n ? overlay(n) : null });
  },
  notify: (n) => ipcRenderer.send("desktop:notify", {
    title: String(n?.title ?? ""), body: String(n?.body ?? ""), url: typeof n?.url === "string" ? n.url : undefined,
  }),
  openExternal: (url) => ipcRenderer.send("desktop:open-external", String(url)),
  retry: () => ipcRenderer.send("desktop:retry"),
  onCommand: (cb) => {
    listeners.add(cb);
    while (queued.length) cb(queued.shift());
    return () => listeners.delete(cb);
  },
});
