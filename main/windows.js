// The two windows: the pet (transparent, always on top, click-through except over her) and Settings.
// Also the pet's render budget (visible / covered by a fullscreen app / on battery), the shared
// foreground-window lookup, and the small pet-window IPC (click-through, drag, chat focus).
const { BrowserWindow, ipcMain, screen, powerMonitor } = require('electron');
const path = require('path');
const win32 = require('../win32');
const screenLook = require('../screen');
const { APP_DIR, W, H, ui } = require('./context');

// Our own processes (a dev run is "electron"), and explorer's desktop window (screen-sized too).
const OWN_PROC = /^(electron|desk-pet)$/i;
const OWN_OR_DESKTOP = /^(electron|desk-pet|explorer)$/i;
const BROWSERS = /^(chrome|msedge|firefox|brave|opera|vivaldi|arc)$/i;

let cursorTimer = null;
function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const win = ui.win = new BrowserWindow({
    width: W, height: H,
    x: workArea.x + workArea.width - W - 20,
    y: workArea.y + workArea.height - H,
    transparent: true, frame: false, resizable: false,
    hasShadow: false, skipTaskbar: true, alwaysOnTop: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(APP_DIR, 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(APP_DIR, 'src', 'index.html'));
  // Start click-through; the renderer turns it off while the cursor is over the character.
  win.setIgnoreMouseEvents(true, { forward: true });

  // Stream the global cursor position (look-at) and system idle time (sleep).
  let sent = '', n = 0;
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return; // nobody to look at
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const c = { x: p.x - b.x, y: p.y - b.y, w: b.width, h: b.height, idle: powerMonitor.getSystemIdleTime() };
    const key = `${c.x},${c.y},${c.idle}`;
    if (key !== sent || ++n % 20 === 0) { sent = key; win.webContents.send('cursor', c); } // nothing changed: once a second will do
  }, 50);
  watchView();
}

function openSettings() {
  if (ui.settingsWin && !ui.settingsWin.isDestroyed()) { ui.settingsWin.show(); ui.settingsWin.focus(); return; }
  const settingsWin = ui.settingsWin = new BrowserWindow({
    width: 820, height: 760, minWidth: 620, minHeight: 520, title: 'Desk Pet settings',
    backgroundColor: '#fbf5ec', autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(APP_DIR, 'settings-preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  settingsWin.loadFile(path.join(APP_DIR, 'src', 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
}

function openChat() {
  screenLook.remember().catch(() => {}); // the window she'd look at, before the chat box takes focus
  if (!ui.win.isVisible()) ui.win.show();
  ui.win.focus();
  ui.win.webContents.send('open-chat');
}

// ---------- foreground window ----------
// One foreground lookup shared by everyone asking within FG_TTL ms (render budget, habits, focus, roaming).
const FG_TTL = 1500;
let fgLast = null;
function foregroundShared() {
  if (fgLast && Date.now() - fgLast.at < FG_TTL) return fgLast.p;
  const p = win32.foreground();
  fgLast = { at: Date.now(), p };
  return p;
}
// A foreground window's rectangle (physical px) in DIP.
const dipRect = (f) => screen.screenToDipRect(null, { x: f.x, y: f.y, width: f.w, height: f.h });

// ---------- render budget ----------
// The renderer draws nothing while she can't be seen (hidden from the tray, minimized) or while a fullscreen
// app (game, video) is in front, unless she's doing something; and it slows down on battery. See src/pet/loop.js.
const FULLSCREEN_POLL_MS = 3000;
let view = {}, viewTimer = null;
function sendView(patch) {
  const next = { ...view, ...patch };
  if (JSON.stringify(next) === JSON.stringify(view)) return;
  view = next;
  if (ui.win && !ui.win.isDestroyed()) ui.win.webContents.send('pet-view', view);
  require('./friend').setView(view);
}
// A fullscreen window in front that isn't hers or the desktop.
async function fullscreenInFront() {
  const f = await foregroundShared();
  if (!f.ok || f.minimized || !f.w || !f.h) return false;
  if (OWN_OR_DESKTOP.test(f.proc || '')) return false;
  const r = dipRect(f);
  const d = screen.getDisplayMatching(r).bounds;
  return r.x <= d.x && r.y <= d.y && r.x + r.width >= d.x + d.width && r.y + r.height >= d.y + d.height;
}
function watchView() {
  const { win } = ui;
  const shown = () => win.isVisible() && !win.isMinimized();
  const update = () => sendView({ visible: shown() });
  for (const ev of ['show', 'hide', 'minimize', 'restore']) win.on(ev, update);
  win.webContents.on('did-finish-load', () => { require('./friend').petReloaded(); view = {}; sendView({ visible: shown(), battery: powerMonitor.isOnBatteryPower(), covered: false }); });
  powerMonitor.on('on-battery', () => sendView({ battery: true }));
  powerMonitor.on('on-ac', () => sendView({ battery: false }));
  clearInterval(viewTimer);
  viewTimer = setInterval(async () => {
    if (!win || win.isDestroyed()) return;
    if (!shown()) return; // hidden: already drawing nothing, no need to ask
    sendView({ covered: await fullscreenInFront() });
  }, FULLSCREEN_POLL_MS);
}
function stopTimers() { clearInterval(cursorTimer); clearInterval(viewTimer); }

// ---------- pet window IPC ----------
ipcMain.on('set-ignore-mouse', (_e, ignore) => {
  if (!ignore) screenLook.remember().catch(() => {}); // cursor reached her: note the window before a click focuses her
  if (ui.win && !ui.win.isDestroyed()) ui.win.setIgnoreMouseEvents(ignore, { forward: true });
});
ipcMain.on('drag', (_e, { dx, dy }) => {
  const [x, y] = ui.win.getPosition();
  ui.win.setPosition(Math.round(x + dx), Math.round(y + dy));
});
ipcMain.on('chat-focus', (_e, on) => {
  if (on) { ui.win.setIgnoreMouseEvents(false); ui.win.focus(); }
});

module.exports = {
  OWN_PROC, OWN_OR_DESKTOP, BROWSERS,
  getView: () => view, createWindow, openSettings, openChat, foregroundShared, dipRect, stopTimers,
};
