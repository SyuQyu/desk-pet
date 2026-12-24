// The other character comes over: Ren when Hana is your pet, Hana when Ren is. Their window is the pet's own page once
// more (preload-friend.js), without microphone, voice, chat or AI, so a visit costs only the drawing. src/pet/duo.js in
// the pet's page decides what the two of them do and say; this side opens the window, keeps the two next to each other
// and closes it again. config.friend: 'off' | 'ask' (only when asked, the default) | 'sometimes' (also drops by).
const { BrowserWindow, ipcMain, screen, powerMonitor } = require('electron');
const path = require('path');
const { APP_DIR, SELFTEST, W, H, config, active, ui } = require('./context');

const GAP = 172;                       // px between the two of them
const STAY_MIN = 15, DROP_BY_MIN = 8;  // minutes
let win = null, timer = null, leaveAt = 0, side = -1, dropped = 0, checkedAt = 0;
const mode = () => (['off', 'ask', 'sometimes'].includes(config.friend) ? config.friend : 'ask');
const otherKey = () => Object.keys(config.characters || {}).find((k) => k !== config.character) || null;
const name = () => config.characters[otherKey()]?.name || 'the other one';
const here = () => !!win && !win.isDestroyed();
const tell = (o) => { if (here()) win.webContents.send('friend-cmd', o); };
const petAlive = () => !!ui.win && !ui.win.isDestroyed();
const told = () => { if (petAlive()) ui.win.webContents.send('friend', { here: here() && win.isVisible(), side, name: name() }); if (ui.tray) require('./tray').buildTrayMenu(); };

/** Where the friend belongs: on the left of the pet, or on the right when there's no room there. */
function spot(pet, area, was = -1) {
  const cx = pet.x + W / 2, room = (s) => (s < 0 ? cx - GAP - 60 >= area.x : cx + GAP + 60 <= area.x + area.width);
  const s = room(was) ? was : room(-was) ? -was : was;
  return { side: s, x: Math.round(pet.x + s * GAP), y: area.y + area.height - H };
}
const where = () => { const b = ui.win.getBounds(); return spot(b, screen.getDisplayMatching(b).workArea, side); };

function visit(minutes = STAY_MIN) {
  if (mode() === 'off') return `Failed: visits are switched off (Settings, Behavior, "${name()} comes over").`;
  if (!otherKey()) return 'Failed: there is no other character.';
  if (here()) { leaveAt = Date.now() + minutes * 60000; return `${name()} is already here.`; }
  if (!petAlive()) return 'Failed: the pet window is not open.';
  const model = require('./models').findModel(otherKey());
  if (!model) return `Failed: ${name()} has no 3D model on this PC yet.`;
  const at = where(); side = at.side;
  win = new BrowserWindow({
    width: W, height: H, x: at.x, y: at.y, show: false,
    transparent: true, frame: false, resizable: false, hasShadow: false, skipTaskbar: true, alwaysOnTop: true, focusable: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(APP_DIR, 'preload-friend.js'), contextIsolation: true, nodeIntegration: false },
  });
  const mine = win;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true, { forward: true });
  win.webContents.on('console-message', (e) => { if (SELFTEST || e.level === 'error') console.log('[friend]', e.level, e.message); });
  win.on('closed', () => { if (win === mine) { win = null; clearInterval(timer); told(); } });
  win.loadFile(path.join(APP_DIR, 'src', 'index.html'));
  leaveAt = Date.now() + minutes * 60000;
  let n = 0;
  clearInterval(timer);
  timer = setInterval(() => {
    if (!here() || !petAlive()) return gone();
    if (!win.isVisible()) return;
    const p = screen.getCursorScreenPoint(), b = win.getBounds();
    win.webContents.send('cursor', { x: p.x - b.x, y: p.y - b.y, w: b.width, h: b.height, idle: powerMonitor.getSystemIdleTime() });
    if (++n % 10) return; // the rest once a second
    if (!ui.win.isVisible() || Date.now() > leaveAt) return leave();
    const pet = ui.win.getBounds(), area = screen.getDisplayMatching(pet).workArea;
    if (pet.y < area.y + area.height - H - 8) return; // the pet is up on a window or being carried: wait below
    const to = where();
    if (Math.abs(to.x - b.x) > 46 || to.side !== side) { if (to.side !== side) { side = to.side; told(); } tell({ do: 'walk', x: to.x }); }
  }, 100);
  return `${name()} is coming over and stands next to you in a few seconds (for about ${minutes} minutes; you two talk by yourselves).`;
}
let leaving = null;
/** They say goodbye first (duo.js answers with "leave"), and go anyway when that takes too long. */
function leave() {
  if (!here()) return `${name()} isn't here.`;
  if (!leaving) { leaving = setTimeout(go, 9000); if (petAlive() && win.isVisible()) ui.win.webContents.send('friend', { bye: true }); else go(); }
  return `${name()} says goodbye and goes home.`;
}
function go() { clearTimeout(leaving); if (!here()) return; tell({ do: 'leave' }); leaving = setTimeout(gone, 1100); }
function gone() { clearTimeout(leaving); leaving = null; clearInterval(timer); const w = win; win = null; if (w && !w.isDestroyed()) w.destroy(); if (petAlive()) told(); }

ipcMain.handle('friend-config', () => {
  const k = otherKey(), { findModel, findAnimations, findProps } = require('./models');
  return { ...active(), ...config.characters[k], characterKey: k, friend: true, speak: false, wake: { enabled: false }, roam: false, mischief: 'off', followUser: false, performance: 'guest', hasKeys: {},
    modelUrl: findModel(k), animations: findAnimations(), props: findProps() };
});
ipcMain.on('friend-ready', () => { if (!here()) return; const at = where(); side = at.side; win.setPosition(at.x, at.y); win.showInactive(); win.webContents.send('pet-view', { visible: true, covered: false, battery: false }); tell({ do: 'arrive' }); told(); });
ipcMain.on('friend-ignore', (_e, ignore) => { if (here()) win.setIgnoreMouseEvents(!!ignore, { forward: true }); });
ipcMain.on('friend-drag', (_e, { dx, dy }) => { if (!here()) return; const [x, y] = win.getPosition(); win.setPosition(Math.round(x + dx), Math.round(y + dy)); });
ipcMain.handle('friend-walk', (_e, dx) => { if (!here()) return 0; const [x, y] = win.getPosition(); win.setPosition(Math.round(x + dx), y); return 0; });
ipcMain.handle('friend-fall', () => {
  if (!here()) return false;
  const w = win, b = w.getBounds(), { workArea } = screen.getDisplayMatching(b), toY = workArea.y + workArea.height - H;
  if (Math.abs(toY - b.y) < 12) return false;
  const ms = Math.min(700, 160 + Math.sqrt(Math.abs(toY - b.y)) * 14), t0 = Date.now();
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      if (w.isDestroyed()) { clearInterval(iv); return resolve(false); }
      const k = Math.min(1, (Date.now() - t0) / ms);
      w.setPosition(b.x, Math.round(b.y + (toY - b.y) * k * k));
      if (k >= 1) { clearInterval(iv); resolve(true); }
    }, 16);
  });
});
// From the pet's page (duo.js): what the friend should do. Poked: the pet hears of it.
ipcMain.on('friend-cmd', (e, c) => { if (petAlive() && e.sender === ui.win.webContents && c && typeof c === 'object') { if (c.do === 'leave') go(); else tell(c); } });
ipcMain.on('friend-poked', () => { if (petAlive()) ui.win.webContents.send('friend', { poked: true }); });
/** Said by windows.js when the pet can't be seen or a fullscreen app is in front. */
const setView = (v) => { if (here()) win.webContents.send('pet-view', v); };

// Dropping by without being asked: at most every hour and a half, while you're there and nothing is fullscreen.
async function dropBy() {
  if (mode() !== 'sometimes' || SELFTEST || here() || Date.now() - checkedAt < 5 * 60000) return;
  checkedAt = Date.now();
  if (Date.now() - dropped < 90 * 60000 || Math.random() > 0.12 || !petAlive() || !ui.win.isVisible() || powerMonitor.getSystemIdleTime() > 60 || powerMonitor.isOnBatteryPower()) return;
  if (require('../focus').publicState().phase === 'focus' || require('./windows').getView().covered || (await require('./around').around()).work === 'meet') return;
  dropped = Date.now(); visit(DROP_BY_MIN);
}
function start() { dropped = Date.now() - 60 * 60000; setInterval(() => dropBy().catch((e) => console.error('[friend]', e.message)), 60000); }
/** The pet's page started again (another character, settings saved): the friend goes, or is told apart. */
function petReloaded() { if (here()) gone(); }
const trayItem = () => (mode() === 'off' || !otherKey() ? null : { label: here() ? `Send ${name()} home` : `Invite ${name()} over`, click: () => { if (here()) leave(); else console.log('[friend]', visit()); } });

/** PET_SELFTEST_FRIEND: a picture of the friend's window. */
const picture = async () => (here() ? (await win.webContents.capturePage()).toPNG() : null);

const at = () => (here() ? win.getBounds().x : null);
module.exports = { at, picture, visit, leave, here, start, setView, petReloaded, trayItem, name, _test: { spot, GAP } };
