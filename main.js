// Desk Pet — main process: transparent always-on-top window, tray, drag, click-through,
// walking along the taskbar, idle detection, and the OpenRouter chat brain.
const {
  app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, powerMonitor, globalShortcut, shell,
} = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const brain = require('./brain');
const voice = require('./voice');

const CONFIG_FILE = path.join(__dirname, 'config.json');
const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
if (process.env.PET_CHARACTER) config.character = process.env.PET_CHARACTER; // testing override
if (process.env.PET_NOWALK) config.walk = false;
if (process.env.PET_NOSLEEP) config.sleepAfterSec = 1e9;
const MODELS_DIR = path.join(__dirname, 'models');
// Active character settings merged over the shared ones (name, personality, lines, hello).
const active = () => ({ ...config, ...config.characters[config.character], characterKey: config.character });
const modelsDir = () => path.join(MODELS_DIR, config.character);
const W = 320, H = 500;
const HOTKEY = config.chatHotkey || 'Control+Alt+H';
const VOICE_HOTKEY = config.voiceHotkey || 'Control+Alt+Space';

let win, tray, cursorTimer;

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
    if (!win || win.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    win.webContents.send('cursor', {
      x: p.x - b.x, y: p.y - b.y, w: b.width, h: b.height,
      idle: powerMonitor.getSystemIdleTime(),
    });
  }, 50);
}

function switchCharacter(key) {
  if (key === config.character) return;
  config.character = key;
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
  brain.init(active(), __dirname);
  voice.init(active());
  buildTrayMenu();
  win.webContents.reload();
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, 'src', 'tray.png'));
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  buildTrayMenu();
  tray.on('click', () => (win.isVisible() ? win.hide() : win.show()));
}

function buildTrayMenu() {
  const a = active();
  tray.setToolTip(`${a.name} — ${HOTKEY} to chat`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `${a.name}`, enabled: false },
    { type: 'separator' },
    { label: 'Character', submenu: Object.entries(config.characters).map(([key, c]) => ({
      label: `${c.name} (${key})`, type: 'radio', checked: key === config.character,
      click: () => switchCharacter(key),
    })) },
    { label: `Chat (${HOTKEY})`, click: openChat },
    { label: 'Show / Hide', click: () => (win.isVisible() ? win.hide() : win.show()) },
    { label: 'Always on top', type: 'checkbox', checked: true,
      click: (i) => win.setAlwaysOnTop(i.checked, 'screen-saver') },
    { label: `Talk by voice (${VOICE_HOTKEY})`, click: () => { win.show(); win.webContents.send('voice-toggle'); } },
    { label: 'Speak replies out loud', type: 'checkbox', checked: config.speak !== false,
      click: (i) => { config.speak = i.checked; win.webContents.send('set-speak', i.checked); } },
    { label: 'Walk around', type: 'checkbox', checked: config.walk !== false,
      click: (i) => win.webContents.send('set-walk', i.checked) },
    { label: 'Forget conversation', click: () => brain.reset() },
    { label: 'Reload model', click: () => win.webContents.reload() },
    { label: 'Open models folder', click: () => { fs.mkdirSync(modelsDir(), { recursive: true }); shell.openPath(modelsDir()); } },
    { label: 'DevTools', click: () => win.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

function openChat() {
  if (!win.isVisible()) win.show();
  win.focus();
  win.webContents.send('open-chat');
}

// Pick the first .vrm, else the first .glb/.gltf in models/<character>/ (folders with scene.gltf included).
function findModel() {
  const MODELS_DIR = modelsDir();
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
  const dir = path.join(__dirname, 'animations');
  if (!fs.existsSync(dir)) return {};
  return Object.fromEntries(fs.readdirSync(dir).filter((f) => /\.fbx$/i.test(f))
    .map((f) => [path.basename(f, path.extname(f)).toLowerCase(), pathToFileURL(path.join(dir, f)).href]));
}
ipcMain.handle('get-config', () => ({ ...active(), selftestMode: process.env.PET_SELFTEST_MODE, ...(process.env.PET_WAVEFIX ? { waveFix: Number(process.env.PET_WAVEFIX) } : {}), modelUrl: findModel(), animations: findAnimations(), hotkey: HOTKEY }));
ipcMain.on('set-ignore-mouse', (_e, ignore) => {
  if (win && !win.isDestroyed()) win.setIgnoreMouseEvents(ignore, { forward: true });
});
ipcMain.on('drag', (_e, { dx, dy }) => {
  const [x, y] = win.getPosition();
  win.setPosition(Math.round(x + dx), Math.round(y + dy));
});
// Walking: move sideways, stay inside the screen the pet is on. Returns -1/1 when an edge is hit.
ipcMain.handle('walk', (_e, dx) => {
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  const minX = workArea.x - W * 0.25, maxX = workArea.x + workArea.width - W * 0.75;
  const nx = Math.max(minX, Math.min(maxX, b.x + dx));
  win.setPosition(Math.round(nx), b.y);
  return nx <= minX ? -1 : nx >= maxX ? 1 : 0;
});
// Actions that need a yes are asked in the pet's bubble; reminders are spoken by the pet.
let confirmSeq = 0;
const pendingConfirms = new Map();
const actionCtx = {
  confirm(text) {
    if (!win || win.isDestroyed()) return Promise.resolve(false);
    const id = ++confirmSeq;
    win.webContents.send('confirm', { id, text });
    return new Promise((resolve) => {
      pendingConfirms.set(id, resolve);
      setTimeout(() => { if (pendingConfirms.delete(id)) resolve(false); }, 30000); // no answer = no
    });
  },
  remind(text) { if (win && !win.isDestroyed()) { win.showInactive(); win.webContents.send('remind', text); } },
};
ipcMain.on('confirm-reply', (_e, id, yes) => {
  const r = pendingConfirms.get(id);
  if (r) { pendingConfirms.delete(id); r(!!yes); }
});
ipcMain.handle('chat', (_e, text) => brain.chat(text, actionCtx));
ipcMain.handle('tts', async (_e, text, lang) => {
  const r = await voice.tts(text, lang);
  return { audio: r.audio.buffer.slice(r.audio.byteOffset, r.audio.byteOffset + r.audio.length), lang: r.lang };
});
ipcMain.handle('stt', async (_e, buf, mime) => {
  try { return await voice.stt(Buffer.from(buf), mime); }
  catch (err) { return { error: err.code || err.message }; }
});
ipcMain.on('chat-focus', (_e, on) => {
  if (on) { win.setIgnoreMouseEvents(false); win.focus(); }
});

app.whenReady().then(() => {
  brain.init(active(), __dirname);
  voice.init(active());
  // Allow the microphone for our own page only.
  const { session } = require('electron');
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(perm === 'media' && wc === win?.webContents));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => perm === 'media' && wc === win?.webContents);
  createWindow(); createTray();
  globalShortcut.register(HOTKEY, openChat);
  globalShortcut.register(VOICE_HOTKEY, () => { if (!win.isVisible()) win.show(); win.webContents.send('voice-toggle'); });

  // PET_SELFTEST=out.png : snapshot the window, print renderer logs, quit.
  // PET_SELFTEST_CHAT="hi" : also send one chat message first.
  if (process.env.PET_SELFTEST) {
    win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message));
    win.webContents.once('did-finish-load', () => {
      if (process.env.PET_SELFTEST_CHAT) {
        const t = process.env.PET_SELFTEST_CHAT;
        // "!confirm question" shows the Yes/No bubble instead of chatting.
        if (t.startsWith('!confirm ')) setTimeout(() => actionCtx.confirm(t.slice(9)).then((y) => console.log('[selftest] confirm ->', y)), 1500);
        else setTimeout(() => win.webContents.send('selftest-chat', t), 1500);
      }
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
app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { clearInterval(cursorTimer); app.quit(); });
