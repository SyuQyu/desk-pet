// Connected services: WhatsApp (whatsapp.js), Google Calendar + Gmail (google.js), Spotify (spotify.js)
// and Discord (discord.js). Each reports its state to the Settings window.
const { ipcMain, powerMonitor, shell } = require('electron');
const brain = require('../brain');
const briefing = require('../briefing');
const focus = require('../focus');
const usage = require('../usage');
const wa = require('../whatsapp');
const google = require('../google');
const spotify = require('../spotify');
const discord = require('../discord');
const { USER_DIR, config, saveConfigKey, writeEnvKeys, ui, toSettings } = require('./context');
const { actionCtx, petRemind, briefingReply } = require('./chat');

// ---------- WhatsApp ----------
const waCfg = () => ({ enabled: false, notify: true, ignoreGroups: true, autoReply: [], ...(config.whatsapp || {}) });
const waPending = new Map(); // chatId -> { name, texts[], timer }
let waQueue = Promise.resolve();

// Messages from one chat within a few seconds are handled together, one at a time.
function waIncoming(m) {
  const c = waCfg();
  if (!c.notify || (c.ignoreGroups && m.isGroup)) return;
  if (focus.shouldHold(m.name)) { focus.hold(m); return; } // summarized at the break
  const p = waPending.get(m.chatId) || { name: m.isGroup ? `${m.name} (${m.groupName})` : m.name, texts: [], saved: m.isGroup || m.saved };
  const i = p.texts.push(m.text) - 1;
  if (m.voice) (p.wait ||= []).push(m.voice.hear().then((t) => { p.texts[i] = t; }, () => {})); // a voice note, as text
  clearTimeout(p.timer);
  p.timer = setTimeout(() => { waPending.delete(m.chatId); waQueue = waQueue.then(() => waHandle(m.chatId, p)).catch(() => {}); }, 6000);
  waPending.set(m.chatId, p);
}
async function waHandle(chatId, p) {
  const c = waCfg();
  await Promise.all(p.wait || []);
  const said = p.texts.join(' / ').slice(0, 220);
  const conversation = await wa.recent(chatId, 10).catch(() => []);
  const persona = require('../wapersona');
  const d = p.saved ? await brain.draftReply({ name: p.name, conversation, who: persona.forChat(chatId, said) }) : null;
  const draft = d?.text;
  const auto = !d?.unsure && !persona.sensitive(said) && c.autoReply.some((n) => n && p.name.toLowerCase().includes(String(n).toLowerCase()));
  // Someone not in the contacts: just say who wrote what, no reply drafted and nothing to answer Yes/No to.
  if (!p.saved) {
    ui.win?.webContents.send('wa-say', `WA dari ${p.name} (gak ada di kontak): "${said}"`);
    return;
  }
  if (!draft) {
    const paused = !usage.allows('whatsapp') ? ' (Draft balasan lagi dijeda sampai tengah malam, budget AI hari ini udah habis.)' : '';
    ui.win?.webContents.send('wa-say', `WA dari ${p.name}: "${said}"${paused}`);
    return;
  }
  if (auto) {
    await wa.send(chatId, draft).catch((e) => console.error('[wa] send', e.message));
    ui.win?.webContents.send('wa-say', `Aku udah bales ${p.name}: "${draft}"`);
    return;
  }
  ui.win?.showInactive();
  const yes = await actionCtx.confirm(`WA dari ${p.name}: "${said}"\nBales: "${draft}"?`, 90000);
  if (yes) {
    try { await wa.send(chatId, draft); ui.win?.webContents.send('wa-say', 'Udah aku kirim.'); }
    catch (e) { ui.win?.webContents.send('wa-say', `Gagal kirim: ${e.message}`); }
  }
}
let waLast = '';
function waStart() {
  return wa.start(USER_DIR, {
    status: (s) => {
      const line = `${s.status}${s.me ? ` as ${s.me}` : ''}${s.error ? ` (${s.error})` : ''}`;
      if (line !== waLast) { waLast = line; console.log('[wa]', line); }
      toSettings('wa-state', s);
    },
    message: waIncoming,
    hear: (buf, mime) => require('../voice').hear(buf, mime),
  });
}
function waSetEnabled(enabled) {
  saveConfigKey('whatsapp', { ...waCfg(), enabled }); config.whatsapp = { ...waCfg(), enabled };
}
ipcMain.handle('wa-state', () => wa.getState());
ipcMain.handle('wa-connect', async () => { waSetEnabled(true); return waStart(); });
ipcMain.handle('wa-logout', async () => {
  waSetEnabled(false);
  await wa.logout(); return wa.getState();
});

// ---------- Google Calendar + Gmail (read-only, google.js) ----------
const googleCfg = () => ({ reminders: true, remindMinutes: 10, mailPrivacy: true, mailHide: [], ...(config.google || {}) });
// A reminder due while the pet page is (re)loading waits for it, or it would be lost.
function googleRemind(text) {
  const { win } = ui;
  if (win && !win.isDestroyed() && win.webContents.isLoading()) win.webContents.once('did-finish-load', () => setTimeout(() => petRemind(text), 2000));
  else petRemind(text);
}
function googleReminders() {
  const c = googleCfg();
  google.configure(c); // mail privacy filter
  const remind = (text) => { googleRemind(text); discord.notifyAway(text); };
  // With the server (relay) set up, calendar reminders come from there, once: here or in Discord.
  if (require('./relay-client').configured()) { google.stopReminders(); return; }
  if (c.reminders && google.isConnected() && (!process.env.PET_SELFTEST || process.env.PET_SELFTEST_REMIND)) google.startReminders(remind, { leadMin: c.remindMinutes });
  else google.stopReminders();
}
ipcMain.handle('google-state', () => google.getState());
ipcMain.handle('google-connect', async (_e, keys) => {
  if (keys) writeEnvKeys(keys); // client ID/secret typed but not saved yet
  try {
    await google.connect((url) => shell.openExternal(url)); googleReminders();
    require('./relay-client').shareGoogle(); // her server reads the calendar and mail
  }
  catch (err) { return { ...google.getState(), error: err.message }; }
  return google.getState();
});
ipcMain.handle('google-disconnect', async () => { const s = await google.disconnect(); googleReminders(); return s; });
// The morning briefing (briefing.js) reads today's calendar from here.
briefing.registerSection('calendar', google.briefingSection);

// ---------- Spotify (spotify.js) ----------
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
  onState: (s) => toSettings('discord-state', s),
  hear: (buf, mime) => require('../voice').hear(buf, mime), takeFile: (name, buf) => require('../files').take(name, buf),
  chat: (text, ctx) => (briefing.isRequest(text) ? briefingReply() : brain.chat(text, ctx)),
  // A small line on the PC, so nobody wonders why she's busy; not while focusing.
  petNote: (name) => { if (!focus.isFocusing() && ui.win && !ui.win.isDestroyed()) ui.win.webContents.send('remote-note', `${name || 'Someone'} chatted from Discord`); },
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

module.exports = { waCfg, waStart, waIncoming, googleReminders, focusMusicOffer, discordCfg, discordStart };
