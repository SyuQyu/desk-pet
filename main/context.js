// Shared main-process context: where files live, the loaded config, keys in .env, window sizes,
// hotkeys, and the open windows (`ui`) with small helpers to message them.
//
// Installed: settings, keys, history and the user's own models live in %APPDATA%/Desk Pet
// (the install folder is read-only). From source: everything stays in the project folder.
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const SELFTEST = !!(process.env.PET_SELFTEST || process.env.PET_SELFTEST_SETTINGS);
const APP_DIR = path.join(__dirname, '..');
const USER_DIR = app.isPackaged ? app.getPath('userData') : APP_DIR;
fs.mkdirSync(USER_DIR, { recursive: true });
const CONFIG_FILE = path.join(USER_DIR, 'config.json');
if (!fs.existsSync(CONFIG_FILE)) fs.copyFileSync(path.join(APP_DIR, 'config.json'), CONFIG_FILE);
const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
if (config.autoStart === undefined) config.autoStart = app.isPackaged;
if (process.env.PET_CHARACTER) config.character = process.env.PET_CHARACTER; // testing override
if (process.env.PET_OUTFIT) config.outfit = { female: process.env.PET_OUTFIT, male: process.env.PET_OUTFIT }; // testing override
if (process.env.PET_NOWALK) config.walk = false;
if (process.env.PET_NOSLEEP) config.sleepAfterSec = 1e9;
const MODELS_DIR = path.join(USER_DIR, 'models');
const ANIM_DIR = path.join(USER_DIR, 'animations');
// Active character settings merged over the shared ones (name, personality, lines, hello).
const active = () => ({ ...config, ...config.characters[config.character], characterKey: config.character });
const modelsDir = () => path.join(MODELS_DIR, config.character);

const W = 320, H = 580; // the top 190 px are clear air for the speech bubble
const FEET = H - 50; // her feet are 50 px above the window's bottom edge

const HOTKEY = config.chatHotkey || 'Control+Alt+H';
const VOICE_HOTKEY = config.voiceHotkey || 'Control+Alt+Space';
const CLIP_HOTKEY = config.clipboardHotkey || 'Control+Alt+C';

// Change one top-level setting in the file without writing test overrides into it.
function saveConfigKey(k, v) {
  const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  saved[k] = v;
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(saved, null, 2)}\n`);
}
function applyAutoStart() {
  if (!app.isPackaged) return; // from source there is no stable exe to start
  if (SELFTEST) return; // test runs never touch login items
  app.setLoginItemSettings({ openAtLogin: !!config.autoStart });
}

// ---------- API keys in .env ----------
const ENV_FILE = path.join(USER_DIR, '.env');
const KEY_NAMES = [
  'OPENROUTER_API_KEY', 'GROQ_API_KEY', 'FISH_API_KEY',
  'MONID_API_KEY', // TikTok lookups (tiktok.js)
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', // Google Calendar + Gmail (google.js)
  'SPOTIFY_CLIENT_ID', // Spotify (spotify.js, PKCE: no secret)
  'GITHUB_TOKEN', 'SLACK_TOKEN', // the user's work, read only (work.js)
  'DISCORD_BOT_TOKEN', // chat from the phone (discord.js)
];
// Which keys are set (never the values).
const keyFlags = () => Object.fromEntries(KEY_NAMES.map((k) => [k, !!process.env[k]]));
// Writes KEY=value lines into .env, keeping every other line as it was.
// Listeners told which keys were just saved (main/relay-client.js copies them to the server).
const keyListeners = [];
const onKeysSaved = (fn) => keyListeners.push(fn);
function writeEnvKeys(keys) {
  const saved = {};
  const lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split(/\r?\n/) : [];
  for (const [k, v] of Object.entries(keys)) {
    if (!KEY_NAMES.includes(k) || typeof v !== 'string' || !v.trim()) continue;
    const val = v.trim().replace(/[\r\n]/g, '');
    const i = lines.findIndex((l) => l.startsWith(`${k}=`));
    if (i >= 0) lines[i] = `${k}=${val}`; else lines.push(`${k}=${val}`);
    process.env[k] = val;
    saved[k] = val;
  }
  fs.writeFileSync(ENV_FILE, lines.join('\n').replace(/\n*$/, '\n'));
  if (Object.keys(saved).length) for (const fn of keyListeners) { try { fn(saved); } catch {} }
}

// ---------- open windows ----------
const ui = { win: null, settingsWin: null, tray: null };
const petAlive = () => !!ui.win && !ui.win.isDestroyed();
// Shows the pet window without focusing it and sends it a message.
function showPet(channel, payload) { if (petAlive()) { ui.win.showInactive(); ui.win.webContents.send(channel, payload); } }
function toSettings(channel, payload) { if (ui.settingsWin && !ui.settingsWin.isDestroyed()) ui.settingsWin.webContents.send(channel, payload); }

module.exports = {
  SELFTEST, APP_DIR, USER_DIR, CONFIG_FILE, MODELS_DIR, ANIM_DIR, ENV_FILE, KEY_NAMES,
  config, active, modelsDir, W, H, FEET, HOTKEY, VOICE_HOTKEY, CLIP_HOTKEY,
  saveConfigKey, applyAutoStart, keyFlags, writeEnvKeys, onKeysSaved,
  ui, petAlive, showPet, toSettings,
};
