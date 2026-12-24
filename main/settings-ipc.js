// What the Settings window asks for: load and save settings and keys, app info and updates, the voice test,
// long-term memory, AI usage, and allowed outside links.
const { app, ipcMain, shell } = require('electron');
const fs = require('fs');
const brain = require('../brain');
const voice = require('../voice');
const updater = require('../updater');
const memory = require('../memory');
const rules = require('../rules');
const bond = require('../bond');
const usage = require('../usage');
const { USER_DIR, CONFIG_FILE, ANIM_DIR, config, active, applyAutoStart, keyFlags, writeEnvKeys, ui } = require('./context');
const { findAnimations } = require('./models');
const { googleReminders, discordCfg, discordStart } = require('./connectors');
const { buildTrayMenu } = require('./tray');

ipcMain.handle('settings-load', () => ({
  config: JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')),
  keys: keyFlags(),
  wardrobe: require('../wardrobe').WARDROBE,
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
  require('./presence').start();
  applyAutoStart();
  buildTrayMenu();
  if (ui.win && !ui.win.isDestroyed()) ui.win.webContents.reload();
  return { ok: true, keys: keyFlags() };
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
ipcMain.handle('memory-list', () => memory.list());
ipcMain.handle('memory-delete', (_e, id) => { memory.remove(String(id)); return memory.list(); });
ipcMain.handle('memory-clear', () => { memory.clear(); return memory.list(); });
// How close they are (bond.js).
ipcMain.handle('bond-view', () => bond.view());
ipcMain.handle('bond-remove', (_e, id) => { bond.remove(String(id)); return bond.view(); });
ipcMain.handle('bond-reset', () => { bond.reset(); return bond.view(); });
// Rules learned from corrections (rules.js), newest first.
ipcMain.handle('rules-list', () => rules.list().reverse());
ipcMain.handle('rules-delete', (_e, id) => { rules.remove(String(id)); return rules.list().reverse(); });
ipcMain.handle('usage-summary', () => usage.summary());
// A folder her phone side may take files from (pcfiles.js). Picked in Windows' own dialog; { path } or { error }.
ipcMain.handle('settings-pick-folder', async () => {
  const r = await require('electron').dialog.showOpenDialog({ title: 'Folder she may send files from', properties: ['openDirectory', 'dontAddToRecent'] });
  if (r.canceled || !r.filePaths[0]) return {};
  const bad = require('../pcfiles').badFolder(r.filePaths[0]);
  return bad ? { error: bad } : { path: r.filePaths[0] };
});
ipcMain.handle('settings-open-link', (_e, url) => {
  if (/^https:\/\/(discord\.com|fish\.audio|openrouter\.ai|console\.groq\.com|app\.monid\.ai|console\.cloud\.google\.com|developer\.spotify\.com|www\.spotify\.com|www\.mixamo\.com|github\.com\/SyuQyu\/desk-pet|github\.com\/settings|api\.slack\.com)\//.test(url) || url === 'https://github.com/SyuQyu/desk-pet') shell.openExternal(url);
});
