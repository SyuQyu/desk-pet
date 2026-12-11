// Desk Pet — main process: transparent always-on-top window, tray, drag, click-through,
// walking along the taskbar, idle detection, and the OpenRouter chat brain.
const {
  app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, powerMonitor, globalShortcut, shell,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const brain = require('./brain');
const win32 = require('./win32');
const wa = require('./whatsapp');
const voice = require('./voice');
const habits = require('./habits');
const actions = require('./actions');
const briefing = require('./briefing');
const focus = require('./focus');
const screenLook = require('./screen');
const clipboardHelper = require('./clipboard');
const google = require('./google');
const spotify = require('./spotify');
const updater = require('./updater');
const discord = require('./discord');
const defaultModels = require('./scripts/get-models');

// Installed: settings, keys, history and the user's own models live in %APPDATA%/Desk Pet
// (the install folder is read-only). From source: everything stays in the project folder.
// One pet at a time: starting it again (e.g. from the Start menu) opens Settings instead.
const SELFTEST = !!(process.env.PET_SELFTEST || process.env.PET_SELFTEST_SETTINGS);
if (!SELFTEST && !app.requestSingleInstanceLock()) app.exit(0); // self-tests may run beside a live copy
app.on('second-instance', () => openSettings());
const APP_DIR = __dirname;
const USER_DIR = app.isPackaged ? app.getPath('userData') : __dirname;
fs.mkdirSync(USER_DIR, { recursive: true });
const CONFIG_FILE = path.join(USER_DIR, 'config.json');
if (!fs.existsSync(CONFIG_FILE)) fs.copyFileSync(path.join(APP_DIR, 'config.json'), CONFIG_FILE);
const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
if (config.autoStart === undefined) config.autoStart = app.isPackaged;
if (process.env.PET_CHARACTER) config.character = process.env.PET_CHARACTER; // testing override
if (process.env.PET_NOWALK) config.walk = false;
if (process.env.PET_NOSLEEP) config.sleepAfterSec = 1e9;
const MODELS_DIR = path.join(USER_DIR, 'models');
// Active character settings merged over the shared ones (name, personality, lines, hello).
const active = () => ({ ...config, ...config.characters[config.character], characterKey: config.character });
const modelsDir = () => path.join(MODELS_DIR, config.character);
const W = 320, H = 580; // the top 190 px are clear air for the speech bubble
const ANIM_DIR = path.join(USER_DIR, 'animations');

// Installed app: models and clips that came with the installer (personal build) are copied to USER_DIR once,
// because an update replaces the install folder with the public build, which has none.
// A character is only seeded when the user has no model of their own for it.
function seedFromInstall() {
  if (APP_DIR === USER_DIR) return;
  for (const key of Object.keys(config.characters || {})) {
    const from = path.join(APP_DIR, 'models', key), to = path.join(MODELS_DIR, key);
    if (fs.existsSync(from) && findModelIn(from) && !findModelIn(to)) fs.cpSync(from, to, { recursive: true });
  }
  const anims = path.join(APP_DIR, 'animations');
  if (!fs.existsSync(anims)) return;
  for (const f of fs.readdirSync(anims).filter((x) => /\.fbx$/i.test(x))) {
    const to = path.join(ANIM_DIR, f);
    if (!fs.existsSync(to)) { fs.mkdirSync(ANIM_DIR, { recursive: true }); fs.copyFileSync(path.join(anims, f), to); }
  }
}

// Public build ships no models: fetch the default VRM for any character that has none, then reload.
async function fetchMissingModels() {
  for (const m of defaultModels.MODELS) {
    if (!config.characters?.[m.character]) continue;
    const dirs = [path.join(MODELS_DIR, m.character), path.join(APP_DIR, 'models', m.character)];
    if (dirs.some((d) => findModelIn(d))) continue;
    try {
      console.log('[models] downloading', m.to);
      await defaultModels.download(m, USER_DIR);
      if (m.character === config.character && win && !win.isDestroyed()) win.webContents.reload();
    } catch (e) { console.error('[models] download failed', m.to, e.message); }
  }
}
const HOTKEY = config.chatHotkey || 'Control+Alt+H';
const VOICE_HOTKEY = config.voiceHotkey || 'Control+Alt+Space';
const CLIP_HOTKEY = config.clipboardHotkey || 'Control+Alt+C';

let win, tray, cursorTimer, settingsWin;

// Change one top-level setting in the file without writing test overrides into it.
function saveConfigKey(k, v) {
  const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  saved[k] = v;
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(saved, null, 2)}\n`);
}
function applyAutoStart() {
  if (!app.isPackaged) return; // from source there is no stable exe to start
  if (process.env.PET_SELFTEST || process.env.PET_SELFTEST_SETTINGS) return; // test runs never touch login items
  app.setLoginItemSettings({ openAtLogin: !!config.autoStart });
}

// ---------- settings window ----------
const ENV_FILE = path.join(USER_DIR, '.env');
const KEY_NAMES = ['OPENROUTER_API_KEY', 'GROQ_API_KEY', 'FISH_API_KEY'];
KEY_NAMES.push('MONID_API_KEY'); // TikTok lookups (tiktok.js)
KEY_NAMES.push('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'); // Google Calendar + Gmail (google.js)
KEY_NAMES.push('SPOTIFY_CLIENT_ID'); // Spotify (spotify.js, PKCE: no secret)
KEY_NAMES.push('DISCORD_BOT_TOKEN'); // chat from the phone (discord.js)

function openSettings() {
  if (settingsWin && !settingsWin.isDestroyed()) { settingsWin.show(); settingsWin.focus(); return; }
  settingsWin = new BrowserWindow({
    width: 820, height: 760, minWidth: 620, minHeight: 520, title: 'Desk Pet settings',
    backgroundColor: '#fbf5ec', autoHideMenuBar: true, show: false,
    webPreferences: { preload: path.join(__dirname, 'settings-preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  settingsWin.loadFile(path.join(__dirname, 'src', 'settings.html'));
  settingsWin.once('ready-to-show', () => settingsWin.show());
}

// Writes KEY=value lines into .env, keeping every other line as it was.
function writeEnvKeys(keys) {
  let lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/) : [];
  for (const [k, v] of Object.entries(keys)) {
    if (!KEY_NAMES.includes(k) || typeof v !== 'string' || !v.trim()) continue;
    const val = v.trim().replace(/[\r\n]/g, '');
    const i = lines.findIndex((l) => l.startsWith(`${k}=`));
    if (i >= 0) lines[i] = `${k}=${val}`; else lines.push(`${k}=${val}`);
    process.env[k] = val;
  }
  fs.writeFileSync(ENV_FILE, lines.join('\n').replace(/\n*$/, '\n'));
}

ipcMain.handle('settings-load', () => ({
  config: JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')),
  keys: Object.fromEntries(KEY_NAMES.map((k) => [k, !!process.env[k]])),
}));

ipcMain.handle('settings-save', (_e, patch, keys) => {
  // Start from the file (not the in-memory config, which carries test overrides).
  const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  const merge = (a, b) => {
    for (const [k, v] of Object.entries(b || {})) {
      if (v && typeof v === 'object' && !Array.isArray(v)) a[k] = merge(a[k] && typeof a[k] === 'object' ? a[k] : {}, v);
      else a[k] = v;
    }
    return a;
  };
  merge(saved, patch);
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(saved, null, 2)}\n`);
  const oldToken = process.env.DISCORD_BOT_TOKEN;
  if (keys) writeEnvKeys(keys);
  Object.keys(config).forEach((k) => delete config[k]);
  Object.assign(config, saved);
  brain.init(active(), USER_DIR);
  voice.init(active());
  googleReminders();
  if (discordCfg().enabled && process.env.DISCORD_BOT_TOKEN !== oldToken) discordStart(true); // new token
  applyAutoStart();
  buildTrayMenu();
  if (win && !win.isDestroyed()) win.webContents.reload();
  return { ok: true, keys: Object.fromEntries(KEY_NAMES.map((k) => [k, !!process.env[k]])) };
});
ipcMain.handle('settings-info', () => ({
  version: app.getVersion(), packaged: app.isPackaged, update: updater.getState(),
  animations: Object.keys(findAnimations()).length, animDir: ANIM_DIR,
}));
ipcMain.handle('settings-check-update', () => updater.check(true));
ipcMain.handle('settings-open-anim-folder', () => { fs.mkdirSync(ANIM_DIR, { recursive: true }); shell.openPath(ANIM_DIR); });

ipcMain.handle('settings-test-voice', async (_e, character, voiceCfg) => {
  const c = { ...config, ...config.characters[character], voice: voiceCfg };
  const line = character === 'male' ? 'Tch. Ini suaraku. Puas? ...Not bad, right?' : 'Hmph. Ini suaraku. B-bagus kan? ...Say it sounds nice.';
  voice.init(c);
  try { const r = await voice.tts(line); return { audio: r.audio.buffer.slice(r.audio.byteOffset, r.audio.byteOffset + r.audio.byteLength), voice: r.voice }; }
  catch (err) { return { error: err.message }; }
  finally { voice.init(active()); }
});
// Long-term memory (memory.js): Settings lists what she remembers and can delete it.
const memory = require('./memory');
const usage = require('./usage');
ipcMain.handle('memory-list', () => memory.list());
ipcMain.handle('usage-summary', () => usage.summary());
ipcMain.handle('memory-delete', (_e, id) => { memory.remove(String(id)); return memory.list(); });
ipcMain.handle('memory-clear', () => { memory.clear(); return memory.list(); });
ipcMain.handle('settings-open-link', (_e, url) => {
  if (/^https:\/\/(discord\.com|fish\.audio|openrouter\.ai|console\.groq\.com|app\.monid\.ai|console\.cloud\.google\.com|developer\.spotify\.com|www\.spotify\.com|www\.mixamo\.com|github\.com\/SyuQyu\/desk-pet)\//.test(url) || url === 'https://github.com/SyuQyu/desk-pet') shell.openExternal(url);
});

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  win = new BrowserWindow({
    width: W, height: H,
    x: workArea.x + workArea.width - W - 20,
    y: workArea.y + workArea.height - H,
    transparent: true, frame: false, resizable: false,
    hasShadow: false, skipTaskbar: true, alwaysOnTop: true,
    backgroundColor: '#00000000',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  // Start click-through; the renderer turns it off while the cursor is over the character.
  win.setIgnoreMouseEvents(true, { forward: true });

  // Stream the global cursor position (look-at) and system idle time (sleep).
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return; // nobody to look at
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    win.webContents.send('cursor', {
      x: p.x - b.x, y: p.y - b.y, w: b.width, h: b.height,
      idle: powerMonitor.getSystemIdleTime(),
    });
  }, 50);
  watchView();
}

// ---------- render budget ----------
// The renderer draws nothing while she can't be seen (hidden from the tray, minimized) or while a fullscreen
// app (game, video) is in front, unless she's doing something; and it slows down on battery. See pet.js "loop".
const FULLSCREEN_POLL_MS = 3000;
let view = {}, viewTimer = null;
function sendView(patch) {
  const next = { ...view, ...patch };
  if (JSON.stringify(next) === JSON.stringify(view)) return;
  view = next;
  if (win && !win.isDestroyed()) win.webContents.send('pet-view', view);
}
// A fullscreen window in front that isn't hers or the desktop (explorer's desktop window is screen-sized too).
async function fullscreenInFront() {
  const f = await foregroundShared();
  if (!f.ok || f.minimized || !f.w || !f.h) return false;
  if (/^(electron|desk-pet|explorer)$/i.test(f.proc || '')) return false;
  const r = screen.screenToDipRect(null, { x: f.x, y: f.y, width: f.w, height: f.h });
  const d = screen.getDisplayMatching(r).bounds;
  return r.x <= d.x && r.y <= d.y && r.x + r.width >= d.x + d.width && r.y + r.height >= d.y + d.height;
}
function watchView() {
  const shown = () => win.isVisible() && !win.isMinimized();
  const update = () => sendView({ visible: shown() });
  for (const ev of ['show', 'hide', 'minimize', 'restore']) win.on(ev, update);
  win.webContents.on('did-finish-load', () => { view = {}; sendView({ visible: shown(), battery: powerMonitor.isOnBatteryPower(), covered: false }); });
  powerMonitor.on('on-battery', () => sendView({ battery: true }));
  powerMonitor.on('on-ac', () => sendView({ battery: false }));
  clearInterval(viewTimer);
  viewTimer = setInterval(async () => {
    if (!win || win.isDestroyed()) return;
    if (!shown()) return; // hidden: already drawing nothing, no need to ask
    sendView({ covered: await fullscreenInFront() });
  }, FULLSCREEN_POLL_MS);
}

function switchCharacter(key) {
  if (key === config.character) return;
  config.character = key;
  saveConfigKey('character', key);
  brain.init(active(), USER_DIR);
  voice.init(active());
  buildTrayMenu();
  win.webContents.reload();
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(APP_DIR, 'build-res', 'tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  buildTrayMenu();
  tray.on('click', () => (win.isVisible() ? win.hide() : win.show()));
}

function buildTrayMenu() {
  const a = active();
  tray.setToolTip(`${a.name} — ${HOTKEY} to chat${focus.tooltip()}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `${a.name}`, enabled: false },
    { type: 'separator' },
    { label: 'Character', submenu: Object.entries(config.characters).map(([key, c]) => ({
      label: `${c.name} (${key})`, type: 'radio', checked: key === config.character,
      click: () => switchCharacter(key),
    })) },
    focus.trayItem(),
    { label: 'Settings…', click: openSettings },
    { label: 'Check for updates', click: () => updater.check(true) },
    { label: `Chat (${HOTKEY})`, click: openChat },
    { label: 'Show / Hide', click: () => (win.isVisible() ? win.hide() : win.show()) },
    { label: 'Always on top', type: 'checkbox', checked: true,
      click: (i) => win.setAlwaysOnTop(i.checked, 'screen-saver') },
    { label: `Clipboard helper (${CLIP_HOTKEY})`, click: clipMenu },
    { label: `Talk by voice (${VOICE_HOTKEY})`, click: () => { win.show(); win.webContents.send('voice-toggle'); } },
    { label: 'Speak replies out loud', type: 'checkbox', checked: config.speak !== false,
      click: (i) => { config.speak = i.checked; win.webContents.send('set-speak', i.checked); } },
    { label: 'Walk around', type: 'checkbox', checked: config.walk !== false,
      click: (i) => win.webContents.send('set-walk', i.checked) },
    { label: 'Start with Windows', type: 'checkbox', checked: !!config.autoStart,
      click: (i) => { config.autoStart = i.checked; saveConfigKey('autoStart', i.checked); applyAutoStart(); } },
    { label: 'Forget conversation', click: () => brain.reset() },
    { label: 'Reload model', click: () => win.webContents.reload() },
    { label: 'Open models folder', click: () => { fs.mkdirSync(modelsDir(), { recursive: true }); shell.openPath(modelsDir()); } },
    { label: 'DevTools', click: () => win.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function openChat() {
  screenLook.remember().catch(() => {}); // the window she'd look at, before the chat box takes focus
  if (!win.isVisible()) win.show();
  win.focus();
  win.webContents.send('open-chat');
}

// Pick the first .vrm, else the first .glb/.gltf in models/<character>/ (folders with scene.gltf included).
// The user's own models (models folder in USER_DIR) win over the ones shipped with the app.
function findModel() {
  const dirs = [modelsDir(), path.join(APP_DIR, 'models', config.character)].filter((d, i, a) => a.indexOf(d) === i);
  for (const d of dirs) { const m = findModelIn(d); if (m) return m; }
  return null;
}
function findModelIn(MODELS_DIR) {
  if (!fs.existsSync(MODELS_DIR)) return null;
  const all = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else all.push(p);
  });
  walk(MODELS_DIR);
  const pick = all.find((f) => /\.vrm$/i.test(f)) || all.find((f) => /\.(glb|gltf)$/i.test(f));
  return pick ? pathToFileURL(pick).href : null;
}

// Shared Mixamo clips (animations/<name>.fbx) — retargeted at runtime onto VRM models.
function findAnimations() {
  const out = {};
  for (const dir of [path.join(APP_DIR, 'animations'), ANIM_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => /\.fbx$/i.test(x))) {
      out[path.basename(f, path.extname(f)).toLowerCase()] = pathToFileURL(path.join(dir, f)).href;
    }
  }
  return out;
}
const BROWSERS = /^(chrome|msedge|firefox|brave|opera|vivaldi|arc)$/i;
// One foreground lookup shared by everyone asking within FG_TTL ms (render budget, habits, focus, roaming).
const FG_TTL = 1500;
let fgLast = null;
function foregroundShared() {
  if (fgLast && Date.now() - fgLast.at < FG_TTL) return fgLast.p;
  const p = win32.foreground();
  fgLast = { at: Date.now(), p };
  return p;
}
// The window the user is in, in DIP, with what she's allowed to do to it.
ipcMain.handle('foreground', async () => {
  const f = await foregroundShared();
  if (!f.ok || f.minimized || !f.w || !f.h) return null;
  const r = screen.screenToDipRect(null, { x: f.x, y: f.y, width: f.w, height: f.h });
  const d = screen.getDisplayMatching(r);
  const own = f.proc && /^(electron|desk-pet)$/i.test(f.proc);
  const fullscreen = r.x <= d.bounds.x && r.y <= d.bounds.y && r.width >= d.bounds.width && r.height >= d.bounds.height;
  return { hwnd: f.hwnd, x: r.x, y: r.y, w: r.width, h: r.height, maximized: !!f.zoomed, fullscreen, own,
    browser: BROWSERS.test(f.proc || ''), proc: f.proc };
});

// Hop so her feet land on (fx, fy) in DIP, along an arc. perchRange keeps later walking on that ledge.
function hopTo(fx, fy, ms = 700, perchRange = null) {
  const b = win.getBounds();
  const from = { x: b.x, y: b.y }, to = { x: Math.round(fx - W / 2), y: Math.round(fy - FEET) };
  const lift = Math.min(160, 60 + Math.abs(to.y - from.y) * 0.3);
  const t0 = Date.now();
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ms), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      win.setPosition(Math.round(from.x + (to.x - from.x) * e), Math.round(from.y + (to.y - from.y) * e - Math.sin(k * Math.PI) * lift));
      if (k >= 1) { clearInterval(iv); perch = perchRange; resolve(true); }
    }, 16);
  });
}
ipcMain.handle('hop-to', (_e, fx, fy, perchRange) => hopTo(fx, fy, 700, perchRange));
ipcMain.handle('hop-down', () => {
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  return hopTo(b.x + W / 2, workArea.y + workArea.height - (H - FEET), 650, null);
});
ipcMain.handle('perched', () => !!perch);
// Let go mid-air: fall straight down onto the taskbar (accelerating, no arc). Resolves true if she fell at all.
ipcMain.handle('fall', () => {
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  const toY = workArea.y + workArea.height - H;
  perch = null;
  if (toY - b.y < 12) return false;
  const ms = Math.min(700, 160 + Math.sqrt(toY - b.y) * 14), t0 = Date.now();
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ms);
      win.setPosition(b.x, Math.round(b.y + (toY - b.y) * k * k));
      if (k >= 1) { clearInterval(iv); resolve(true); }
    }, 16);
  });
});

// Harmless pranks. Each checks what's in front first; none types, clicks or closes anything.
ipcMain.handle('mischief', async (_e, kind) => {
  const f = await win32.foreground();
  if (!f.ok) return false;
  const b = win.getBounds();
  if (kind === 'tab') {
    if (!BROWSERS.test(f.proc || '')) return false;
    await win32.ctrlTab();
    return true;
  }
  if (kind === 'nudge') { // tug the window a little toward her
    if (f.zoomed || f.minimized || /^(electron|desk-pet|explorer)$/i.test(f.proc || '')) return false;
    const petPx = screen.dipToScreenPoint({ x: b.x + W / 2, y: b.y + FEET });
    const dir = Math.sign(petPx.x - (f.x + f.w / 2)) || 1;
    for (let i = 1; i <= 12; i++) { await win32.moveWindow(f.hwnd, f.x + dir * i * 6, f.y); await new Promise((r) => setTimeout(r, 30)); }
    return true;
  }
  if (kind === 'cursor') { // drag the mouse pointer over to her hand
    const c = screen.getCursorScreenPoint();
    const target = { x: b.x + W / 2 + (Math.random() < 0.5 ? -40 : 40), y: b.y + H * 0.55 };
    for (let i = 1; i <= 20; i++) {
      const p = screen.dipToScreenPoint({ x: c.x + (target.x - c.x) * (i / 20), y: c.y + (target.y - c.y) * (i / 20) });
      await win32.setCursor(p.x, p.y); await new Promise((r) => setTimeout(r, 25));
    }
    return true;
  }
  return false;
});

ipcMain.handle('get-config', () => ({ ...active(), selftestMode: process.env.PET_SELFTEST_MODE, perfLog: !!process.env.PET_PERF_LOG, selftestWake: !!process.env.PET_SELFTEST_WAKE,
  hasKeys: { openrouter: !!process.env.OPENROUTER_API_KEY, groq: !!process.env.GROQ_API_KEY, fish: !!process.env.FISH_API_KEY }, ...(process.env.PET_WAVEFIX ? { waveFix: Number(process.env.PET_WAVEFIX) } : {}), modelUrl: findModel(), animations: findAnimations(), hotkey: HOTKEY }));
ipcMain.on('set-ignore-mouse', (_e, ignore) => {
  if (!ignore) screenLook.remember().catch(() => {}); // cursor reached her: note the window before a click focuses her
  if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(ignore, { forward: true });
});
ipcMain.on('drag', (_e, { dx, dy }) => {
  const [x, y] = win.getPosition();
  win.setPosition(Math.round(x + dx), Math.round(y + dy));
});
// Walking: move sideways, stay inside the screen the pet is on. Returns -1/1 when an edge is hit.
// ---------- roaming: walking, hopping onto window tops, mischief ----------
const FEET = H - 50; // her feet are 50 px above the window's bottom edge
let perch = null;     // { minX, maxX } in DIP while standing on another window's title bar

ipcMain.handle('walk', (_e, dx) => {
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  let minX = workArea.x - W * 0.25, maxX = workArea.x + workArea.width - W * 0.75;
  if (perch) { minX = Math.max(minX, perch.minX - W / 2); maxX = Math.min(maxX, perch.maxX - W / 2); }
  const nx = Math.max(minX, Math.min(maxX, b.x + dx));
  win.setPosition(Math.round(nx), b.y);
  return nx <= minX ? -1 : nx >= maxX ? 1 : 0;
});
// Actions that need a yes are asked in the pet's bubble; reminders are spoken by the pet.
function petRemind(text) { if (win && !win.isDestroyed()) { win.showInactive(); win.webContents.send('remind', text); } }
let confirmSeq = 0;
const pendingConfirms = new Map();
const actionCtx = {
  confirm(text, ms = 30000) {
    if (!win || win.isDestroyed()) return Promise.resolve(false);
    const id = ++confirmSeq;
    win.webContents.send('confirm', { id, text });
    // PET_SELFTEST_CONFIRM=yes|no : answer the Yes/No bubble by clicking it, 2 s later.
    if (process.env.PET_SELFTEST && process.env.PET_SELFTEST_CONFIRM) {
      console.log('[selftest] asked:', text);
      setTimeout(() => win.webContents.executeJavaScript(`document.getElementById('ask-${process.env.PET_SELFTEST_CONFIRM === 'yes' ? 'yes' : 'no'}').click()`), 2000);
    }
    return new Promise((resolve) => {
      pendingConfirms.set(id, resolve);
      setTimeout(() => { if (pendingConfirms.delete(id)) resolve(false); }, ms); // no answer = no
    });
  },
  status(text) { if (win && !win.isDestroyed()) win.webContents.send('pet-status', text); },
  // Reminders and timers: the pet says it; when the user has been away a while, Discord gets a DM too.
  remind(text) { petRemind(text); discord.notifyAway(text); },
  focus: { start: (m) => focus.start(m, true), stop: () => focus.stop(true), status: () => focus.status() },
};
ipcMain.on('confirm-reply', (_e, id, yes) => {
  const r = pendingConfirms.get(id);
  if (r) { pendingConfirms.delete(id); r(!!yes); }
});
ipcMain.handle('chat', (_e, text) => (briefing.isRequest(text) ? briefingReply() : brain.chat(text, actionCtx)));
// Streaming chat: the reply text is pushed to the pet piece by piece ('chat-delta') so she can start
// speaking the first sentence while the rest is still being written. 'chat-cancel' stops it.
const chatStreams = new Map(); // id -> AbortController
ipcMain.handle('chat-stream', async (e, id, text) => {
  if (briefing.isRequest(text)) return briefingReply();
  const ac = new AbortController();
  chatStreams.set(id, ac);
  const onDelta = (d) => { if (!e.sender.isDestroyed()) e.sender.send('chat-delta', id, d); };
  try { return await brain.chat(text, actionCtx, { onDelta, signal: ac.signal }); }
  finally { chatStreams.delete(id); }
});
ipcMain.on('chat-cancel', (_e, id) => chatStreams.get(id)?.abort());

// ---------- clipboard helper (clipboard.js) ----------
// The hotkey shows Translate / Summarize / Explain / Fix in her bubble; the pick runs on the copied text.
// The clipboard is only read here, on the hotkey, to guess the language of the menu line.
async function clipMenu() {
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.showInactive();
  const { clipboard } = require('electron');
  const text = await clipboard.readText().catch(() => '');
  win.webContents.send('clip-menu', { lang: clipboardHelper.detectLang(text.slice(0, 2000)) || (config.languages || ['en']).slice(-1)[0] });
}
ipcMain.handle('clip-run', (_e, action) => clipboardHelper.run({ action }, actionCtx, { cfg: active() }));

// ---------- morning briefing (briefing.js) ----------
// On demand ("Hana, briefing dong") it answers the chat; the daily one is pushed to the pet.
async function briefingReply() { const r = await briefing.run(); return { emotion: r.emotion, text: r.text, model: r.model || 'briefing', action: 'briefing' }; }
function startBriefing() {
  if (process.env.PET_SELFTEST && !process.env.PET_SELFTEST_BRIEFING) return;
  briefing.startScheduler({
    // While focusing it waits: an "away" reading keeps the daily briefing until focus ends.
    idleSeconds: () => (focus.isFocusing() ? 1e9 : process.env.PET_SELFTEST_BRIEFING ? 0 : powerMonitor.getSystemIdleTime()),
    deliver: (r) => { if (win && !win.isDestroyed()) { win.showInactive(); win.webContents.send('briefing', { emotion: r.emotion, text: r.text, lang: r.lang }); } },
  });
}
// Optional section from habits.js (only when Learning is on and there are a few days of data).
briefing.registerSection('habits', async () => {
  if (!habits.enabled()) return null;
  const pr = habits.buildProfile();
  if (!pr || pr.days < 2) return null;
  // habits counts minutes from 04:00 (its day boundary)
  const hhmm = (m) => { if (!Number.isFinite(m)) return null; const a = (Math.round(m) + 240) % 1440; return `${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`; };
  const bits = [];
  if (hhmm(pr.usualStart)) bits.push(`usually starts the PC day around ${hhmm(pr.usualStart)}`);
  if (pr.morningApp) bits.push(`usually opens ${pr.morningApp.replace(/\.exe$/i, '')} first on weekday mornings`);
  return bits.length ? `Habits: the user ${bits.join(' and ')}.` : null;
});
ipcMain.handle('briefing-now', async () => {
  const r = await briefing.run();
  if (win && !win.isDestroyed()) { win.showInactive(); win.webContents.send('briefing', { emotion: r.emotion, text: r.text, lang: r.lang }); }
  return { text: r.text };
});

// ---------- habits (opt-in learning, see habits.js) ----------
function startHabits() {
  habits.start({
    dir: path.join(USER_DIR, 'data', 'habits'),
    getConfig: () => (focus.isFocusing() ? { ...config.learning, nudges: false } : config.learning), // no nudges while focusing
    foreground: foregroundShared,
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    character: () => config.character,
    say: (text) => { if (win && !win.isDestroyed()) { win.showInactive(); win.webContents.send('nudge', text); } },
    confirm: (text, ms) => actionCtx.confirm(text, ms),
    openApp: (name) => actions.execute('open_app', { name }, actionCtx),
  });
}
ipcMain.handle('habits-open', () => { const d = habits.folder(); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); });
ipcMain.handle('habits-delete', () => ({ deleted: habits.deleteAll() }));

// ---------- WhatsApp ----------
const waCfg = () => ({ enabled: false, notify: true, ignoreGroups: true, autoReply: [], ...(config.whatsapp || {}) });
const waPending = new Map(); // chatId -> { name, texts[], timer }
let waQueue = Promise.resolve();

function waStatus(s) {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('wa-state', s);
}
// Messages from one chat within a few seconds are handled together, one at a time.
function waIncoming(m) {
  const c = waCfg();
  if (!c.notify || (c.ignoreGroups && m.isGroup)) return;
  if (focus.shouldHold(m.name)) { focus.hold(m); return; } // summarized at the break
  const p = waPending.get(m.chatId) || { name: m.isGroup ? `${m.name} (${m.groupName})` : m.name, texts: [] };
  p.texts.push(m.text);
  clearTimeout(p.timer);
  p.timer = setTimeout(() => { waPending.delete(m.chatId); waQueue = waQueue.then(() => waHandle(m.chatId, p)).catch(() => {}); }, 6000);
  waPending.set(m.chatId, p);
}
async function waHandle(chatId, p) {
  const c = waCfg();
  const said = p.texts.join(' / ').slice(0, 220);
  const conversation = await wa.recent(chatId, 10).catch(() => []);
  const draft = await brain.draftReply({ name: p.name, conversation });
  const auto = c.autoReply.some((n) => n && p.name.toLowerCase().includes(String(n).toLowerCase()));
  if (!draft) {
    const paused = !usage.allows('whatsapp') ? ' (Draft balasan lagi dijeda sampai tengah malam, budget AI hari ini udah habis.)' : '';
    win?.webContents.send('wa-say', `WA dari ${p.name}: "${said}"${paused}`);
    return;
  }
  if (auto) {
    await wa.send(chatId, draft).catch((e) => console.error('[wa] send', e.message));
    win?.webContents.send('wa-say', `Aku udah bales ${p.name}: "${draft}"`);
    return;
  }
  win?.showInactive();
  const yes = await actionCtx.confirm(`WA dari ${p.name}: "${said}"\nBales: "${draft}"?`, 90000);
  if (yes) {
    try { await wa.send(chatId, draft); win?.webContents.send('wa-say', 'Udah aku kirim.'); }
    catch (e) { win?.webContents.send('wa-say', `Gagal kirim: ${e.message}`); }
  }
}
// ---------- Google Calendar + Gmail (read-only, google.js) ----------
const googleCfg = () => ({ reminders: true, remindMinutes: 10, mailPrivacy: true, mailHide: [], ...(config.google || {}) });
function googleStatus(s) {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('google-state', s);
}
// A reminder due while the pet page is (re)loading waits for it, or it would be lost.
function googleRemind(text) {
  if (win && !win.isDestroyed() && win.webContents.isLoading()) win.webContents.once('did-finish-load', () => setTimeout(() => petRemind(text), 2000));
  else petRemind(text);
}
function googleReminders() {
  const c = googleCfg();
  google.configure(c); // mail privacy filter
  const remind = (text) => { googleRemind(text); discord.notifyAway(text); };
  if (c.reminders && google.isConnected() && (!process.env.PET_SELFTEST || process.env.PET_SELFTEST_REMIND)) google.startReminders(remind, { leadMin: c.remindMinutes });
  else google.stopReminders();
}
ipcMain.handle('google-state', () => google.getState());
ipcMain.handle('google-connect', async (_e, keys) => {
  if (keys) writeEnvKeys(keys); // client ID/secret typed but not saved yet
  try { await google.connect((url) => shell.openExternal(url)); googleReminders(); }
  catch (err) { return { ...google.getState(), error: err.message }; }
  return google.getState();
});
ipcMain.handle('google-disconnect', async () => { const s = await google.disconnect(); googleReminders(); return s; });
// ---------- Spotify (spotify.js) ----------
function spotifyStatus(s) {
  if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('spotify-state', s);
}
ipcMain.handle('spotify-state', () => spotify.getState());
ipcMain.handle('spotify-connect', async (_e, keys) => {
  if (keys) writeEnvKeys(keys); // client ID typed but not saved yet
  try { await spotify.connect((url) => shell.openExternal(url)); }
  catch (err) { return { ...spotify.getState(), error: err.message }; }
  return spotify.getState();
});
ipcMain.handle('spotify-disconnect', () => spotify.disconnect());
// When a focus session starts, offer the user's focus playlist (Settings → Spotify, off by default).
let lastFocusPhase = 'off';
async function focusMusicOffer() {
  const phase = focus.publicState().phase;
  const started = phase === 'focus' && lastFocusPhase !== 'focus';
  lastFocusPhase = phase;
  const c = config.spotify || {};
  if (!started || !c.focusMusic || !spotify.isConnected()) return;
  const what = (c.focusPlaylist || '').trim();
  const yes = await actionCtx.confirm(config.character === 'male' ? 'Mau aku puterin musik buat fokus?' : 'Mau aku puterin musik buat fokus? B-biar kamu betah aja...', 20000);
  if (!yes) return;
  try { console.log('[spotify] focus music:', await spotify.play(what || 'fokus', what ? 'my_playlist' : 'mood')); }
  catch (err) { console.error('[spotify] focus music', err.message); }
}
// The morning briefing (briefing.js) reads today's calendar from here.
briefing.registerSection('calendar', google.briefingSection);

// ---------- Discord: chat from the phone (discord.js) ----------
const discordCfg = () => ({ ...discord.DEFAULTS, ...(config.discord || {}) });
function discordSave(patch) {
  const next = { ...discordCfg(), ...patch };
  config.discord = next;
  saveConfigKey('discord', next);
}
const discordHooks = {
  getConfig: discordCfg,
  saveConfig: discordSave,
  getToken: () => process.env.DISCORD_BOT_TOKEN,
  onState: (s) => { if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('discord-state', s); },
  chat: (text, ctx) => (briefing.isRequest(text) ? briefingReply() : brain.chat(text, ctx)),
  // A small line on the PC, so nobody wonders why she's busy; not while focusing.
  petNote: (name) => { if (!focus.isFocusing() && win && !win.isDestroyed()) win.webContents.send('remote-note', `${name || 'Someone'} chatted from Discord`); },
  petRemind: (text) => googleRemind(text),
  idleSeconds: () => powerMonitor.getSystemIdleTime(),
  focus: actionCtx.focus,
};
function discordStart(restart) { return restart ? discord.restart(discordHooks) : discord.start(discordHooks); }
ipcMain.handle('discord-state', () => discord.getState());
ipcMain.handle('discord-connect', async (_e, keys) => {
  if (keys) writeEnvKeys(keys); // token typed but not saved yet
  discordSave({ enabled: true });
  return discordStart(true);
});
ipcMain.handle('discord-disconnect', async () => { discordSave({ enabled: false }); return discord.stop(); });
ipcMain.handle('discord-unpair', () => discord.unpair());

function waStart() { return wa.start(USER_DIR, { status: waStatus, message: waIncoming }); }

ipcMain.handle('wa-state', () => wa.getState());
ipcMain.handle('wa-connect', async () => { saveConfigKey('whatsapp', { ...waCfg(), enabled: true }); config.whatsapp = { ...waCfg(), enabled: true }; return waStart(); });
ipcMain.handle('wa-logout', async () => {
  saveConfigKey('whatsapp', { ...waCfg(), enabled: false }); config.whatsapp = { ...waCfg(), enabled: false };
  await wa.logout(); return wa.getState();
});
// context: the text around this piece (the user's message, earlier sentences), so a short sentence
// like "Hmph." still gets the voice of the language the reply is in.
ipcMain.handle('tts', async (_e, text, lang, context) => {
  const t0 = Date.now();
  const r = await voice.tts(text, lang || (context ? voice.detectLang(`${context} ${text}`) : undefined));
  if (SELFTEST) console.log('[tts]', r.voice, `${Date.now() - t0}ms`, `${text.length} chars`);
  return { audio: r.audio.buffer.slice(r.audio.byteOffset, r.audio.byteOffset + r.audio.length), lang: r.lang };
});
ipcMain.handle('stt', async (_e, buf, mime, hint) => {
  try { return await voice.stt(Buffer.from(buf), mime, hint); }
  catch (err) { return { error: err.code || err.message }; }
});
// ---------- offline wake word: sherpa-onnx keyword spotter in a utility process (kws-worker.js) ----------
let kwsProc = null, kwsReady = null, kwsEnds = new Map(), kwsEndId = 0;
function kwsStop() {
  if (kwsProc) kwsProc.kill();
  kwsProc = null; kwsReady = null;
  for (const res of kwsEnds.values()) res([]);
  kwsEnds.clear();
}
ipcMain.handle('kws-start', (_e, names, opts = {}) => {
  if (!kwsProc) {
    const { utilityProcess } = require('electron');
    kwsProc = utilityProcess.fork(path.join(__dirname, 'kws-worker.js'), [], { serviceName: 'Desk Pet wake word', stdio: 'inherit' });
    kwsProc.on('message', (m) => {
      if (m.type === 'hit' && win && !win.isDestroyed()) win.webContents.send('kws-hit', m.name);
      else if (m.type === 'end') { kwsEnds.get(m.id)?.(m.hits); kwsEnds.delete(m.id); }
      else if (m.type === 'ready' || m.type === 'error') { kwsReady?.(m); kwsReady = null; }
    });
    kwsProc.on('exit', (code) => { if (kwsProc) console.error('[kws] worker exited', code); kwsProc = null; });
  }
  return new Promise((resolve) => {
    kwsReady = resolve;
    kwsProc.postMessage({ type: 'init', names, threshold: opts.threshold, boost: opts.boost });
    setTimeout(() => { if (kwsReady === resolve) { kwsReady = null; resolve({ type: 'error', message: 'timeout' }); } }, 15000);
  });
});
ipcMain.on('kws-audio', (_e, samples) => kwsProc?.postMessage({ type: 'audio', samples }));
ipcMain.handle('kws-end', () => new Promise((resolve) => {
  if (!kwsProc) return resolve([]);
  const id = ++kwsEndId;
  kwsEnds.set(id, resolve);
  kwsProc.postMessage({ type: 'end', id });
}));
ipcMain.on('kws-stop', kwsStop);
app.on('will-quit', kwsStop);
// PET_SELFTEST_WAKE="a.wav;b.wav": play 16 kHz mono WAVs into the wake word instead of the microphone.
ipcMain.handle('selftest-wake-audio', () => (process.env.PET_SELFTEST_WAKE || '').split(';').filter(Boolean).map((f) => {
  const b = fs.readFileSync(f);
  let p = 12;
  while (p < b.length && b.toString('ascii', p, p + 4) !== 'data') p += 8 + b.readUInt32LE(p + 4);
  const pcm = new Int16Array(b.buffer.slice(b.byteOffset + p + 8, b.byteOffset + p + 8 + (b.readUInt32LE(p + 4) & ~1)));
  return { file: path.basename(f), samples: Float32Array.from(pcm, (v) => v / 32768) };
}));

ipcMain.on('chat-focus', (_e, on) => {
  if (on) { win.setIgnoreMouseEvents(false); win.focus(); }
});

// ---------- focus mode (Pomodoro): see focus.js ----------
let focusTrayTimer = null;
focus.init({
  userDir: USER_DIR,
  config: () => config,
  character: () => config.character,
  emit: (ch, payload) => { if (win && !win.isDestroyed()) { if (ch === 'focus-say') win.showInactive(); win.webContents.send(ch, payload); } },
  confirm: (text, ms) => actionCtx.confirm(text, ms),
  releaseHeld: (msgs) => msgs.forEach(waIncoming),
  foreground: foregroundShared,
  changed: () => {
    if (!tray) return;
    buildTrayMenu();
    clearInterval(focusTrayTimer); // keep the "min left" in the tray fresh while a phase runs
    if (focus.publicState().phase !== 'off') focusTrayTimer = setInterval(buildTrayMenu, 30000);
    focusMusicOffer();
  },
});
ipcMain.handle('focus-state', () => focus.publicState());

app.whenReady().then(() => {
  win32.warmup();
  applyAutoStart();
  if (waCfg().enabled && !process.env.PET_SELFTEST) waStart();
  brain.init(active(), USER_DIR);
  voice.init(active());
  if (!process.env.PET_SELFTEST) startHabits();
  briefing.init({ getConfig: active, userDir: USER_DIR, brain, whatsapp: wa });
  screenLook.init(() => config, USER_DIR);
  google.init(USER_DIR, { stateChanged: googleStatus });
  spotify.init(USER_DIR, { stateChanged: spotifyStatus, open: (url) => shell.openExternal(url) });
  googleReminders();
  if (discordCfg().enabled && (!process.env.PET_SELFTEST || process.env.PET_SELFTEST_DISCORD)) discordStart();
  // Allow the microphone for our own page only.
  const { session } = require('electron');
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'media' && wc === win?.webContents));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => perm === 'media' && wc === win?.webContents);
  try { seedFromInstall(); } catch (e) { console.error('[models] copy from install folder failed', e.message); }
  createWindow(); createTray();
  win.webContents.once('did-finish-load', () => setTimeout(startBriefing, 6000));
  if (!process.env.PET_SELFTEST || process.env.PET_SELFTEST_FETCH) fetchMissingModels();
  if (!process.env.PET_SELFTEST || process.env.PET_UPDATE_URL) {
    updater.init({
      enabled: () => config.autoUpdate !== false,
      confirm: (text) => { win?.showInactive(); return actionCtx.confirm(text, 120000); },
      say: (text) => { win?.showInactive(); win?.webContents.send('wa-say', text); },
      onState: (s) => { if (settingsWin && !settingsWin.isDestroyed()) settingsWin.webContents.send('update-state', s); },
    });
  }
  // First run of the installed app: no keys yet, so show Settings where they can be pasted.
  if (app.isPackaged && !process.env.PET_SELFTEST && !process.env.OPENROUTER_API_KEY && !fs.existsSync(ENV_FILE)) openSettings();
  globalShortcut.register(HOTKEY, openChat);
  globalShortcut.register(VOICE_HOTKEY, () => { if (!win.isVisible()) win.show(); win.webContents.send('voice-toggle'); });
  if (!globalShortcut.register(CLIP_HOTKEY, clipMenu)) console.error('[clipboard] hotkey taken:', CLIP_HOTKEY);

  // PET_SELFTEST_SETTINGS=out.png : snapshot the settings window and quit.
  if (process.env.PET_SELFTEST_SETTINGS) {
    openSettings();
    if (process.env.PET_SELFTEST_WA) waStart();
    settingsWin.webContents.on('console-message', (e) => console.log('[settings]', e.level, e.message));
    setTimeout(async () => {
      const run = (js) => settingsWin.webContents.executeJavaScript(js);
      if (process.env.PET_SELFTEST_WA) await run("tabs.jump('connections', document.getElementById('waStatus').closest('.row'))");
      // PET_SELFTEST_JS="…" : run this in the settings page first (click a button, open a tab).
      if (process.env.PET_SELFTEST_JS) { await run(process.env.PET_SELFTEST_JS); await new Promise((r) => setTimeout(r, 600)); }
      const img = await settingsWin.webContents.capturePage();
      fs.writeFileSync(process.env.PET_SELFTEST_SETTINGS, img.toPNG());
      // PET_SELFTEST_TABS=1 : also snapshot every tab, as out-<tab>.png next to out.png.
      if (process.env.PET_SELFTEST_TABS) {
        for (const t of await run("[...document.querySelectorAll('[role=tab]')].map((t) => t.dataset.tab)")) {
          await run(`tabs.show('${t}')`); await new Promise((r) => setTimeout(r, 300));
          fs.writeFileSync(process.env.PET_SELFTEST_SETTINGS.replace(/\.png$/i, `-${t}.png`), (await settingsWin.webContents.capturePage()).toPNG());
        }
      }
      console.log('settings snapshot saved', JSON.stringify({ ...wa.getState(), qr: !!wa.getState().qr })); await wa.stop(); app.quit();
    }, Number(process.env.PET_SELFTEST_MS || 3000));
  }
  // PET_METRICS=out.csv : every second, write each process's CPU % (app.getAppMetrics) for perf work.
  // PET_METRICS_HIDE=ms : hide the pet window that long after start (the "hidden via tray" case).
  if (process.env.PET_METRICS) {
    const out = fs.createWriteStream(process.env.PET_METRICS);
    out.write('t,type,pid,cpu\n');
    const t0 = Date.now();
    setInterval(() => {
      for (const m of app.getAppMetrics()) out.write(`${((Date.now() - t0) / 1000).toFixed(1)},${m.type}${m.serviceName ? `:${m.serviceName}` : ''},${m.pid},${m.cpu.percentCPUUsage.toFixed(2)}\n`);
    }, 1000);
    if (process.env.PET_METRICS_HIDE) setTimeout(() => win.hide(), Number(process.env.PET_METRICS_HIDE));
  }
  // PET_SELFTEST_CLIP="text" : put this text on the clipboard for the test (what was there is put back at
  // quit); PET_SELFTEST_CLIP_MENU=ms opens the hotkey menu after that long (or press the real hotkey);
  // PET_SELFTEST_CLIP_PICK=translate|summarize|explain|fix clicks that button 1.5 s after the menu shows.
  if (process.env.PET_SELFTEST && process.env.PET_SELFTEST_CLIP !== undefined) {
    const { clipboard, ClipboardItem } = require('electron');
    // What the user had (text, html, rtf, picture) is kept in memory and written back before quitting.
    const KEEP = ['text/plain', 'text/html', 'text/rtf', 'image/png'];
    const saved = clipboard.read().then(async (items) => {
      const out = {};
      for (const it of items) for (const t of it.types) if (KEEP.includes(t) && !out[t]) out[t] = await it.getType(t).catch(() => null);
      return out;
    }).catch(() => ({}));
    saved.then(() => clipboard.writeText(process.env.PET_SELFTEST_CLIP.replace(/\\n/g, '\n')));
    let restored = false;
    app.on('will-quit', (ev) => {
      if (restored) return;
      ev.preventDefault();
      (async () => {
        // The clipboard is shared with every other app: if something else copied meanwhile, it is
        // neither printed nor touched.
        const now = await clipboard.readText().catch(() => '');
        const test = process.env.PET_SELFTEST_CLIP.replace(/\\n/g, '\n');
        if (now === clipboardHelper.lastWritten()) console.log('[selftest] clipboard at the end (hers):', JSON.stringify(now.slice(0, 400)), `(${now.length} chars)`);
        else if (now === test) console.log('[selftest] clipboard at the end: the test text, unchanged');
        else { console.log('[selftest] clipboard changed by another app meanwhile: not shown, not put back'); return; }
        const back = Object.fromEntries(Object.entries(await saved).filter(([, v]) => v));
        clipboard.clear();
        if (Object.keys(back).length) await clipboard.write([new ClipboardItem(back)]).catch((e) => console.error('[selftest] restore', e.message));
        console.log('[selftest] clipboard put back:', Object.keys(back).join(', ') || 'empty');
      })().finally(() => { restored = true; app.quit(); });
    });
    const pick = process.env.PET_SELFTEST_CLIP_PICK;
    const open = () => {
      clipMenu(); console.log('[selftest] clip menu opened');
      if (pick) setTimeout(() => win.webContents.executeJavaScript(`document.querySelector('#pick [data-act="${pick}"]').click()`), 1500);
    };
    if (pick) { globalShortcut.unregister(CLIP_HOTKEY); globalShortcut.register(CLIP_HOTKEY, open); }
    if (process.env.PET_SELFTEST_CLIP_MENU) win.webContents.once('did-finish-load', () => setTimeout(open, Number(process.env.PET_SELFTEST_CLIP_MENU)));
  }
  // PET_SELFTEST=out.png : snapshot the window, print renderer logs, quit.
  // PET_SELFTEST_CHAT="hi" : also send one chat message first.
  if (process.env.PET_SELFTEST) {
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message));
    win.webContents.once('did-finish-load', () => {
      if (process.env.PET_SELFTEST_FOCUS) setTimeout(() => console.log('[selftest]', focus.start(Number(process.env.PET_SELFTEST_FOCUS))), 1500);
      if (process.env.PET_SELFTEST_WA_FAKE) { // fake incoming WhatsApp messages "name:text|name:text"
        process.env.PET_SELFTEST_WA_FAKE.split('|').forEach((x, i) => setTimeout(() => {
          const [name, text] = x.split(':'); console.log('[selftest] fake WA from', name, focus.shouldHold(name) ? '(held)' : '(through)');
          waIncoming({ chatId: `fake-${name}`, name, text, isGroup: false });
        }, 3000 + i * 500));
      }
      if (process.env.PET_SELFTEST_CHAT) {
        const t = process.env.PET_SELFTEST_CHAT;
        // "!confirm question" shows the Yes/No bubble instead of chatting.
        if (t.startsWith('!confirm ')) setTimeout(() => actionCtx.confirm(t.slice(9)).then((y) => console.log('[selftest] confirm ->', y)), 1500);
        else setTimeout(() => win.webContents.send('selftest-chat', t), Number(process.env.PET_SELFTEST_CHAT_MS || 1500)); // CHAT_MS: time to click another window first
      }
      // PET_SELFTEST_NUDGE=games|lateNight|stretch : run one habits sample on a faked clock/foreground (habits.js).
      if (process.env.PET_SELFTEST_NUDGE) setTimeout(() => require('./scripts/habits-demo').run(process.env.PET_SELFTEST_NUDGE, {
        say: (text) => win.webContents.send('nudge', text), character: () => config.character,
      }).then((r) => console.log('[selftest] nudge ->', JSON.stringify(r))), 1500);
    });
    // PET_SELFTEST_FRAMES=n : n snapshots, PET_SELFTEST_EVERY ms apart (out-0.png, out-1.png ...).
    const frames = Number(process.env.PET_SELFTEST_FRAMES || 1), every = Number(process.env.PET_SELFTEST_EVERY || 400);
    setTimeout(async () => {
      for (let i = 0; i < frames; i++) {
        const img = await win.webContents.capturePage();
        const out = frames > 1 ? process.env.PET_SELFTEST.replace(/\.png$/i, `-${i}.png`) : process.env.PET_SELFTEST;
        fs.writeFileSync(out, img.toPNG());
        if (i < frames - 1) await new Promise((r) => setTimeout(r, every));
      }
      console.log('snapshot saved', frames);
      app.quit();
    }, Number(process.env.PET_SELFTEST_MS || 4000));
  }
});
app.on('will-quit', () => { discord.stop(); google.stopReminders(); spotify.cancelLogin(); globalShortcut.unregisterAll(); win32.stop(); wa.stop(); });
app.on('window-all-closed', () => { clearInterval(cursorTimer); clearInterval(viewTimer); app.quit(); });
