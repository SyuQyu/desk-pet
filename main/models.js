// Character models and animation clips: where to find them, copying them out of the install folder,
// downloading the default VRMs, and the 'get-config' answer the pet page starts from.
const { ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const defaultModels = require('../scripts/get-models');
const { APP_DIR, USER_DIR, MODELS_DIR, ANIM_DIR, config, active, HOTKEY, ui } = require('./context');

// Pick the first .vrm, else the first .glb/.gltf in models/<character>/ (folders with scene.gltf included).
// The user's own models (models folder in USER_DIR) win over the ones shipped with the app.
function findModel(key = config.character) {
  const dirs = [path.join(MODELS_DIR, key), path.join(APP_DIR, 'models', key)].filter((d, i, a) => a.indexOf(d) === i);
  for (const d of dirs) { const m = findModelIn(d); if (m) return m; }
  return null;
}
function findModelIn(dir) {
  if (!fs.existsSync(dir)) return null;
  const all = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else all.push(p);
  });
  walk(dir);
  const found = all.find((f) => /\.vrm$/i.test(f)) || all.find((f) => /\.(glb|gltf)$/i.test(f));
  return found ? pathToFileURL(found).href : null;
}

// Shared clips: Mixamo (animations/<name>.fbx, retargeted at runtime onto VRM models) and motion recordings (<name>.json, tools/bvh_to_clip.py).
function findAnimations() {
  const out = {};
  for (const dir of [path.join(APP_DIR, 'animations'), ANIM_DIR]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => /\.(fbx|json)$/i.test(x))) {
      out[path.basename(f, path.extname(f)).toLowerCase()] = pathToFileURL(path.join(dir, f)).href;
    }
  }
  return out;
}

// Optional prop models (e.g. from Sketchfab) for her activities: models/props/tv.glb, bed.glb, pouf.glb.
// Without them she uses the built-in ones (src/pet/props.js). The user's own folder wins.
function findProps() {
  const out = {};
  for (const dir of [path.join(APP_DIR, 'models', 'props'), path.join(MODELS_DIR, 'props')]) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir).filter((x) => /^(tv|bed|pouf)\.(glb|gltf)$/i.test(x))) {
      out[path.basename(f, path.extname(f)).toLowerCase()] = pathToFileURL(path.join(dir, f)).href;
    }
  }
  return out;
}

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
  for (const f of fs.readdirSync(anims).filter((x) => /\.(fbx|json)$/i.test(x))) {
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
      if (m.character === config.character && ui.win && !ui.win.isDestroyed()) ui.win.webContents.reload();
    } catch (e) { console.error('[models] download failed', m.to, e.message); }
  }
}

// Everything the pet page needs to start: the active character, test switches, which keys exist, model and clips.
ipcMain.handle('get-config', () => ({ ...active(), selftestMode: process.env.PET_SELFTEST_MODE, perfLog: !!process.env.PET_PERF_LOG, selftestWake: !!process.env.PET_SELFTEST_WAKE, selftestHang: process.env.PET_SELFTEST_HANG, selftestAct: process.env.PET_SELFTEST_ACT, selftestHour: process.env.PET_SELFTEST_HOUR, selftestZoom: process.env.PET_SELFTEST_ZOOM, selftestRoom: process.env.PET_SELFTEST_ROOM,
  hasKeys: { openrouter: !!process.env.OPENROUTER_API_KEY, groq: !!process.env.GROQ_API_KEY, fish: !!process.env.FISH_API_KEY }, ...(process.env.PET_WAVEFIX ? { waveFix: Number(process.env.PET_WAVEFIX) } : {}), modelUrl: findModel(), animations: findAnimations(), props: findProps(), hotkey: HOTKEY }));

module.exports = { findModel, findProps, findAnimations, seedFromInstall, fetchMissingModels };
