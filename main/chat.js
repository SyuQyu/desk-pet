// Talking to her: the streamed chat, the Yes/No bubble actions ask through (actionCtx.confirm), reminders,
// the clipboard helper, the morning briefing, and starting habit learning.
const { ipcMain, clipboard, powerMonitor, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const brain = require('../brain');
const actions = require('../actions');
const briefing = require('../briefing');
const focus = require('../focus');
const habits = require('../habits');
const clipboardHelper = require('../clipboard');
const discord = require('../discord');
const { USER_DIR, config, active, ui, showPet } = require('./context');
const { foregroundShared } = require('./windows');

// ---------- what actions may do through the pet ----------
// Actions that need a yes are asked in the pet's bubble; reminders are spoken by the pet.
function petRemind(text) { showPet('remind', text); }
// Her connections as they are now, so she doesn't guess them from old messages.
function statusLines() {
  const w = require('../whatsapp').getState();
  const r = require('./relay-client').getState();
  return [
    w.status === 'ready' ? `WhatsApp is connected here (as ${w.me || 'the user'}).` : `WhatsApp on this PC is not connected (${w.status}).`,
    ...(require('./relay-client').configured() ? [r.status === 'connected' ? 'You are connected to your server: Discord, and WhatsApp there, keep working when the PC is off.' : 'Your server connection is down right now.'] : []),
  ];
}
let confirmSeq = 0;
const pendingConfirms = new Map();
const actionCtx = {
  confirm(text, ms = 30000) {
    const { win } = ui;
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
  status(text) { if (ui.win && !ui.win.isDestroyed()) ui.win.webContents.send('pet-status', text); },
  // Reminders and timers: the pet says it; when the user has been away a while, Discord gets a DM too.
  remind(text) { petRemind(text); discord.notifyAway(text); require('./relay-client').awayDm(text); }, // lazy: relay-client needs this file
  focus: { start: (m) => focus.start(m, true), stop: () => focus.stop(true), status: () => focus.status() },
  // pet_activity: watch TV, lie on the bed, peek, sit on a window, glitch (main/activities.js, src/pet/activities.js).
  petActivity: (activity, opts) => require('./activities').petActivity(activity, opts),
  // discord_status: her on the user's Discord profile (main/presence.js).
  discordStatus: (action, opts) => require('./presence').status(action, opts),
  // meeting_record: recording a meeting for the minutes (main/meeting.js).
  meeting: (action, title) => require('./meeting').meeting(action, title),
  // voice_control: listening for her name, and speaking replies out loud. Saved, and applied at once.
  voiceControl(what, on) {
    const { saveConfigKey } = require('./context');
    const win = ui.win && !ui.win.isDestroyed() ? ui.win : null;
    if (what === 'speak') {
      config.speak = on; saveConfigKey('speak', on);
      win?.webContents.send('set-speak', on);
      return on ? 'Speaking replies out loud again.' : 'Replies are text only now (not spoken).';
    }
    const wake = { ...(config.wake || {}), enabled: on };
    config.wake = wake; saveConfigKey('wake', wake);
    win?.webContents.send('set-wake', on);
    return on ? 'Listening for your name again (voice command on).' : 'Voice command off: no longer listening for your name. The mic button and Ctrl+Alt+Space still work.';
  },
};
ipcMain.on('confirm-reply', (_e, id, yes) => {
  const r = pendingConfirms.get(id);
  if (r) { pendingConfirms.delete(id); r(!!yes); }
});

// ---------- chat ----------
// Streaming chat: the reply text is pushed to the pet piece by piece ('chat-delta') so she can start
// speaking the first sentence while the rest is still being written. 'chat-cancel' stops it.
const chatStreams = new Map(); // id -> AbortController
ipcMain.handle('chat-stream', async (e, id, text, images) => {
  // Pictures pasted or dropped into the chat box: up to 3 image data URLs of 8 MB each.
  images = (Array.isArray(images) ? images : []).filter((u) => typeof u === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/.test(u) && u.length < 11e6).slice(0, 3);
  if (!images.length && briefing.isRequest(text)) return briefingReply();
  const ac = new AbortController();
  chatStreams.set(id, ac);
  const onDelta = (d) => { if (!e.sender.isDestroyed()) e.sender.send('chat-delta', id, d); };
  const ack = (text) => { if (!e.sender.isDestroyed()) e.sender.send('chat-ack', id, text); }; // "bentar ya", before a slow reply
  try {
    // Connected to the server: it holds her mind (one memory and history with Discord). Otherwise she
    // answers here, and the exchange goes to the server once it's back (sync.js).
    const remote = await require('./relay-client').chat(text, { images, onDelta, onAck: ack, signal: ac.signal });
    if (remote) { if (remote.text) remote.model ||= 'server'; return remote; }
    return await brain.chat(text, { ...actionCtx, ack, statusLines: statusLines(), ...(images.length ? { images } : {}) }, { onDelta, signal: ac.signal });
  }
  finally { chatStreams.delete(id); }
});
ipcMain.on('chat-cancel', (_e, id) => chatStreams.get(id)?.abort());

// ---------- clipboard helper (clipboard.js) ----------
// The hotkey shows Translate / Summarize / Explain / Fix in her bubble; the pick runs on the copied text.
// The clipboard is only read here, on the hotkey, to guess the language of the menu line.
async function clipMenu() {
  const { win } = ui;
  if (!win || win.isDestroyed()) return;
  if (!win.isVisible()) win.showInactive();
  const text = await clipboard.readText().catch(() => '');
  win.webContents.send('clip-menu', { lang: clipboardHelper.detectLang(text.slice(0, 2000)) || (config.languages || ['en']).slice(-1)[0] });
}
ipcMain.handle('clip-run', (_e, action) => clipboardHelper.run({ action }, actionCtx, { cfg: active() }));

// ---------- morning briefing (briefing.js) ----------
// On demand ("Hana, briefing dong") it answers the chat; the daily one is pushed to the pet.
async function briefingReply() { const r = await briefing.run(); return { emotion: r.emotion, text: r.text, model: r.model || 'briefing', action: 'briefing' }; }
const sayBriefing = (r) => showPet('briefing', { emotion: r.emotion, text: r.text, lang: r.lang });
function startBriefing() {
  if (process.env.PET_SELFTEST && !process.env.PET_SELFTEST_BRIEFING) return;
  briefing.startScheduler({
    // While focusing it waits: an "away" reading keeps the daily briefing until focus ends.
    idleSeconds: () => (focus.isFocusing() ? 1e9 : process.env.PET_SELFTEST_BRIEFING ? 0 : powerMonitor.getSystemIdleTime()),
    deliver: sayBriefing,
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
  sayBriefing(r);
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
    say: (text) => showPet('nudge', text),
    confirm: (text, ms) => actionCtx.confirm(text, ms),
    openApp: (name) => actions.execute('open_app', { name }, actionCtx),
  });
}
ipcMain.handle('habits-open', () => { const d = habits.folder(); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); });
ipcMain.handle('habits-delete', () => ({ deleted: habits.deleteAll() }));

module.exports = { actionCtx, petRemind, clipMenu, briefingReply, startBriefing, startHabits };
