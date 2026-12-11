// Auto-update from GitHub Releases (SyuQyu/desk-pet) with electron-updater.
// Checks a little after start and every 6 h, downloads in the background, then the pet asks
// whether to restart now. A "no" still installs the update the next time the app quits.
// PET_UPDATE_URL=http://host/dir points the updater at a plain folder (latest.yml + installer) for testing.
const { app } = require('electron');

const EVERY = 6 * 60 * 60 * 1000;
let au = null, opts = null, timer = null, asking = false, readyVersion = null;
let state = { status: 'idle', version: app.getVersion() };

function setState(s) {
  state = { ...state, ...s };
  opts?.onState?.(state);
}

function updater() {
  if (au) return au;
  ({ autoUpdater: au } = require('electron-updater'));
  au.autoDownload = true;
  au.autoInstallOnAppQuit = true;
  au.disableWebInstaller = true;
  au.logger = { info: (m) => console.log('[update]', m), warn: (m) => console.warn('[update]', m), error: (m) => console.error('[update]', m), debug: () => {} };
  if (process.env.PET_UPDATE_URL) au.setFeedURL({ provider: 'generic', url: process.env.PET_UPDATE_URL });
  au.on('checking-for-update', () => setState({ status: 'checking', error: null }));
  au.on('update-not-available', () => setState({ status: 'latest', checkedAt: Date.now() }));
  au.on('update-available', (i) => setState({ status: 'downloading', available: i.version, percent: 0 }));
  au.on('download-progress', (p) => setState({ status: 'downloading', percent: Math.round(p.percent) }));
  au.on('error', (e) => setState({ status: 'error', error: String(e?.message || e).split('\n')[0] }));
  au.on('update-downloaded', (i) => { readyVersion = i.version; setState({ status: 'ready', available: i.version }); askRestart(); });
  return au;
}

async function askRestart() {
  if (asking || !readyVersion) return;
  asking = true;
  try {
    const yes = await opts.confirm(`Update ${readyVersion} udah ke-download. Restart sekarang buat pasang? (Restart now to install?)`);
    if (yes) { opts.beforeQuit?.(); updater().quitAndInstall(true, true); }
    else opts.say?.('Oke, nanti aku pasang pas kamu tutup aku.');
  } finally { asking = false; }
}

// manual: started from the tray or Settings, so the pet also says when there's nothing new.
async function check(manual = false) {
  if (!app.isPackaged && !process.env.PET_UPDATE_URL) {
    if (manual) opts?.say?.('Update cuma jalan di versi yang di-install. (Updates only work in the installed app.)');
    return state;
  }
  if (readyVersion) { if (manual) askRestart(); return state; }
  try {
    await updater().checkForUpdates();
    if (manual && state.status === 'latest') opts?.say?.(`Udah versi terbaru kok, ${app.getVersion()}.`);
  } catch (e) {
    setState({ status: 'error', error: String(e?.message || e).split('\n')[0] });
    if (manual) opts?.say?.('Gagal cek update. Internetnya nyala?');
  }
  return state;
}

// o: { enabled(): bool, confirm(text): Promise<bool>, say(text), beforeQuit(), onState(state) }
function init(o) {
  opts = o;
  clearInterval(timer);
  timer = setInterval(() => { if (opts.enabled()) check(); }, EVERY);
  setTimeout(() => { if (opts.enabled()) check(); }, Number(process.env.PET_UPDATE_DELAY_MS || 15000));
}

module.exports = { init, check, getState: () => state };
