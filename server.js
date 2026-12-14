#!/usr/bin/env node
// Server mode: Desk Pet without the pet, for a VPS that stays on when the PC is off.
// It runs the parts that don't need your PC:
//   - Discord DMs: chat with her, timers, WhatsApp, calendar, mail, briefing, AI cost (discord.js)
//   - WhatsApp: new messages come to Discord; reply drafts are sent only after a Yes there (whatsapp.js)
//   - Google Calendar reminders as Discord DMs (google.js)
// PC tools (open apps, media keys, screen, lock, power, ...) are refused here: there is no PC.
// Start: `npm run server` in this folder. It reads config.json, .env and data/ from here (or $DESKPET_DIR).
// Turn Discord and WhatsApp off in the desktop app while this runs, or both would answer.
require('./server/electron-stub');
const fs = require('fs');
const path = require('path');
const brain = require('./brain');
const discord = require('./discord');
const wa = require('./whatsapp');
const google = require('./google');
const briefing = require('./briefing');
const usage = require('./usage');
const relay = require('./server/relay');

const DIR = process.env.DESKPET_DIR || __dirname;
const CONFIG_FILE = path.join(DIR, 'config.json');
const config = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
const active = () => ({ ...config, ...config.characters[config.character], characterKey: config.character });
function saveConfigKey(key, value) {
  config[key] = value;
  const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  saved[key] = value;
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(saved, null, 2)}\n`);
}
const log = (...a) => console.log(new Date().toISOString().slice(0, 19), ...a);

// Tools that run here. PC things go to the Desk Pet app on the PC through the relay when it is connected.
const SERVER_TOOLS = new Set(['set_timer', 'whatsapp_unread', 'whatsapp_send', 'whatsapp_delete', 'daily_briefing',
  'get_ai_cost', 'calendar_upcoming', 'gmail_unread_summary']);
const PC_TOOLS = new Set([...discord.PC_TOOLS, 'look_at_screen', 'pc_screenshot', 'focus_mode', 'habits_summary', 'voice_control', 'pet_activity']
  .filter((n) => !/^spotify_/.test(n))); // Spotify works from here (Web API), music still plays on the PC
// Everything that isn't a PC thing runs here (memory, timers, WhatsApp, calendar, mail, TikTok, Spotify...).
const serverOk = (name) => SERVER_TOOLS.has(name) || !PC_TOOLS.has(name);
const blockTool = (name) => {
  if (serverOk(name)) return null;
  if (PC_TOOLS.has(name)) {
    if ((name === 'look_at_screen' || name === 'pc_screenshot') && !discordCfg().allowLook) return 'Failed: looking at the PC screen from Discord is turned off (allowLook in the server config).';
    return relay.connected() ? null : 'Failed: the Desk Pet app on the user\'s PC is not running or not connected, so PC things (apps, screen, screenshots, media keys, lock, power) can\'t be done right now. Tell the user to turn the PC (and Desk Pet) on.';
  }
  return 'Failed: this can only be done at the PC.';
};
// actions.execute hands PC tools to this (after the Yes in Discord); images come back as files in the chat.
const delegate = {
  has: (name) => PC_TOOLS.has(name) && relay.connected(),
  async run(name, args, ctx) {
    const r = await relay.call(name, args, ctx.userText, 90000, ctx.via || 'discord');
    if (r.image && ctx.sendImage) await ctx.sendImage(Buffer.from(r.image, 'base64'), 'screen.jpg');
    return String(r.result || 'Done.');
  },
};

// One database for everything she knows (store.js): memory, chat history, WhatsApp watch rules and notes.
require('./store').useSqlite(path.join(DIR, 'data', 'hana.db'));
log('[store] database:', path.join(DIR, 'data', 'hana.db'));
brain.init(active(), DIR);
briefing.init({ getConfig: active, userDir: DIR, brain, whatsapp: wa });
google.init(DIR, { stateChanged: (s) => log('[google]', s.status || JSON.stringify(s)) });
briefing.registerSection('calendar', google.briefingSection);

// ---------- sync with the PC (sync.js over server/relay.js) ----------
const sync = require('./sync').create({ dir: DIR, send: (m) => relay.send(m), otherVia: 'di PC' });
relay.on('memory', (m) => sync.handle(m));
relay.on('turns', (m) => sync.handle(m));
relay.on('wawatch', (m) => sync.handle(m));
// ---------- the pet's conversation (the PC sends every chat turn here; one mind for both places) ----------
const pcChats = new Map(); // id -> AbortController
relay.on('chat', async (m) => {
  const id = m.id, ac = new AbortController();
  pcChats.set(id, ac);
  const images = (Array.isArray(m.images) ? m.images : []).filter((u) => typeof u === 'string' && /^data:image\//.test(u)).slice(0, 3);
  const ctx = {
    via: 'pc', server: true, delegate, remind: remindUser, statusLines: statusLines(),
    ...(images.length ? { images } : {}),
    // Yes/No goes to the pet's bubble; no answer (or no PC) is a No.
    confirm: async (text, ms = 60000) => !!(await relay.request({ type: 'confirm', text: String(text) }, ms + 5000))?.yes,
    status: (text) => relay.send({ type: 'chat-status', id, text: String(text) }),
    runClip: async (clip) => (await relay.request({ type: 'clip', clip }, 120000))?.reply || { emotion: 'sad', text: 'Clipboard-nya gak bisa aku baca sekarang.', error: true },
  };
  let reply;
  try {
    reply = await brain.runAs('pc', () => brain.chat(String(m.text || '').slice(0, 4000), ctx, {
      onDelta: (d) => relay.send({ type: 'chat-delta', id, d }), signal: ac.signal,
    }));
  } catch (err) {
    log('[pet chat]', err.message);
    reply = { emotion: 'sad', text: err.name === 'AbortError' ? '' : `Error: ${err.message}`, error: true };
  } finally { pcChats.delete(id); }
  relay.send({ type: 'chat-done', id, reply });
});
// API keys saved in the PC's Settings: written to the server's .env and used at once.
const SYNC_KEYS = ['OPENROUTER_API_KEY', 'GROQ_API_KEY', 'FISH_API_KEY', 'MONID_API_KEY', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'SPOTIFY_CLIENT_ID', 'DISCORD_BOT_TOKEN'];
relay.on('keys', (m) => {
  const keys = Object.entries(m.keys || {}).filter(([k, v]) => SYNC_KEYS.includes(k) && typeof v === 'string' && v.trim() && v.length < 500);
  if (!keys.length) return;
  const file = path.join(DIR, '.env');
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split(/\r?\n/) : [];
  for (const [k, v] of keys) {
    const val = v.trim().replace(/[\r\n]/g, '');
    const i = lines.findIndex((l) => l.startsWith(`${k}=`));
    if (i >= 0) lines[i] = `${k}=${val}`; else lines.push(`${k}=${val}`);
    process.env[k] = val;
  }
  fs.writeFileSync(file, lines.join('\n').replace(/\n*$/, '\n'), { mode: 0o600 });
  log('[keys] from the PC:', keys.map(([k]) => k).join(', '));
  if (keys.some(([k]) => k === 'DISCORD_BOT_TOKEN')) log('[keys] new Discord token: used after the next restart');
});
relay.on('chat-cancel', (m) => pcChats.get(m.id)?.abort());
relay.on('dm', (m) => discord.dm(`⏰ ${String(m.text || '').slice(0, 1500)}`).catch(() => {})); // PC timer, user away
// A reminder rings once: on the PC when the user is at it, otherwise as a Discord DM.
async function remindUser(text) {
  const r = await relay.request({ type: 'remind', text }, 10000);
  if (r?.shown) { log('[remind] rang on the PC'); return; }
  log(`[remind] ${r ? 'user away from the PC' : 'PC not connected'}: Discord DM`);
  await discord.dm(`⏰ ${text}`).catch((err) => log('[remind]', err.message));
}

// ---------- Discord ----------
const discordCfg = () => ({ ...discord.DEFAULTS, ...(config.discord || {}), enabled: true, awayDm: true });
let lastPair = null, onStateLast = '';
discord.start({
  getConfig: discordCfg,
  saveConfig: (patch) => saveConfigKey('discord', { ...(config.discord || {}), ...patch }),
  getToken: () => process.env.DISCORD_BOT_TOKEN,
  onState: () => {
    const s = discord.getState();
    const line = `${s.status}${s.bot ? ` as ${s.bot}` : ''}${s.owner ? `, paired with ${s.owner.name}` : ''}${s.error ? ` (${s.error})` : ''}`;
    if (line !== onStateLast) log('[discord]', line);
    onStateLast = line;
    // Not paired yet: the code to DM the bot is printed here (journalctl -u desk-pet) instead of Settings.
    if (s.pairCode && s.pairCode !== lastPair) { lastPair = s.pairCode; log(`[discord] PAIRING CODE: ${s.pairCode} (DM it to the bot)`); }
    if (s.status === 'ready') waNotifyQr();
  },
  chat: async (text, ctx) => {
    if (/^\W*(qr|login|scan)\s*(wa|whatsapp)?\W*$/i.test(text)) { // a fresh WhatsApp login QR
      if (wa.getState().status === 'ready') return { emotion: 'happy', text: 'WhatsApp-nya udah nyambung kok, gak perlu scan lagi.' };
      await wa.stop().catch(() => {}); waQrSent = null; waQrMsg = null; waQrSince = 0; waRun();
      return { emotion: 'neutral', text: 'Oke, QR baru aku kirim sebentar lagi di sini.' };
    }
    if (briefing.isRequest(text)) { const r = await briefing.run(); return { emotion: r.emotion, text: r.text }; }
    return brain.chat(text, { ...ctx, server: true, delegate, remind: remindUser, statusLines: statusLines() });
  },
  blockTool,
  petNote() {}, petRemind() {},
  idleSeconds: () => 1e9, // the user is never "at the server": reminders always go to Discord
  focus: null,
});

// ---------- scheduled tasks ("tiap pagi jam 8 rangkum email"): run as a Discord turn, the result DMed ----------
require('./commands').startScheduler(async (s) => {
  log('[schedule] running', s.id, JSON.stringify(s.task));
  const ctx = {
    remote: 'discord', via: 'jadwal', server: true, delegate, blockTool, remind: remindUser, statusLines: statusLines(),
    confirm: (text) => discord.askOwner(`🗓️ (jadwal) ${text}`, 10 * 60000),
    sendImage: (buffer, name) => discord.dmFile('', buffer, name),
    status() {}, focus: null, images: [],
  };
  const r = await brain.runAs('jadwal', () => brain.chat(`[Scheduled task the user set earlier (${s.days} ${s.time}); do it now and report the result] ${s.task}`, ctx));
  await discord.dm(`🗓️ ${s.task}\n${String(r.text || '').slice(0, 1800)}`);
});

// What she knows for sure about her connections, so she never guesses them from old messages.
function statusLines() {
  const w = wa.getState();
  return [
    w.status === 'ready' ? `WhatsApp is connected (as ${w.me || 'the user'}): you can read, send and delete messages.`
      : `WhatsApp is not connected (${w.status}); the user can type "qr wa" to get a login QR here.`,
    relay.connected() ? 'The user\'s PC is on and connected: PC things work.' : 'The user\'s PC is off or Desk Pet isn\'t running there: PC things can\'t be done now.',
  ];
}

// ---------- watchdog: Discord alerts when something breaks, and the nightly database backup ----------
var watchdog = require('./server/watchdog').start({
  dir: DIR, log, store: require('./store'), relay,
  dm: (text) => discord.dm(text),
  ready: () => discord.getState().status === 'ready',
});

// ---------- WhatsApp ----------
const waCfg = () => ({ enabled: false, notify: true, ignoreGroups: true, autoReply: [], ...(config.whatsapp || {}) });
const waPending = new Map();
let waQueue = Promise.resolve(), waQr = null, waQrSent = null;
// The WhatsApp login QR changes every ~20 s, so one DM is kept up to date with the newest QR (an old one fails
// to scan). After 10 minutes without a scan WhatsApp is put to sleep until the user types "qr wa".
const QR_TEXT = 'WhatsApp di server minta login: buka WhatsApp di HP → Perangkat tertaut → Tautkan perangkat, terus scan QR ini. QR-nya ganti sendiri tiap ~20 detik, scan yang paling baru.';
let waQrMsg = null, waQrSince = 0;
async function waNotifyQr() {
  if (!waQr || waQr === waQrSent) return;
  const qr = waQr, png = Buffer.from(qr.split(',')[1], 'base64');
  if (!waQrSince) waQrSince = Date.now();
  if (Date.now() - waQrSince > 10 * 60000) {
    waQrSince = 0; waQr = null;
    await wa.stop().catch(() => {});
    if (waQrMsg) await waQrMsg.edit({ content: 'QR WhatsApp-nya udah lewat 10 menit, aku matiin dulu. Ketik **qr wa** kalau mau login lagi.', files: [] }).catch(() => {});
    waQrMsg = null;
    return;
  }
  waQrSent = qr;
  try {
    if (waQrMsg) await waQrMsg.edit({ content: `${QR_TEXT}\n-# diperbarui ${new Date().toLocaleTimeString('id-ID')}`, files: [{ attachment: png, name: 'whatsapp-qr.png' }] });
    else waQrMsg = await discord.dmFile(QR_TEXT, png, 'whatsapp-qr.png') || null;
    if (!waQrMsg) waQrSent = null; // not paired yet: try again on the next QR
  } catch (err) { waQrSent = null; waQrMsg = null; log('[wa] qr dm', err.message); }
}
function waLinked() {
  waQrSince = 0; waQr = null;
  if (waQrMsg) waQrMsg.edit({ content: '✅ WhatsApp di server udah nyambung.', files: [] }).catch(() => {});
  waQrMsg = null;
}
function waRun() {
  return wa.start(DIR, {
    status: (s) => {
      log('[wa]', s.status, s.me ? `as ${s.me}` : '', s.error || '');
      watchdog?.waState(s);
      waQr = s.qr || null;
      if (s.status === 'ready') { waLinked(); setTimeout(() => refreshStyle(), 20000); }
      // The saved login was refused: start over in a few seconds with a clean session and a new QR.
      if (s.status === 'off' && s.loggedOut) { waQrSent = null; setTimeout(() => { if (wa.getState().status === 'off') waRun(); }, 5000); }
      if (waQr) waNotifyQr();
    },
    message: waIncoming,
  });
}
function waIncoming(m) {
  const c = waCfg();
  if (!c.notify || (c.ignoreGroups && m.isGroup)) return;
  const p = waPending.get(m.chatId) || { name: m.isGroup ? `${m.name} (${m.groupName})` : m.name, texts: [], saved: m.isGroup || m.saved };
  p.texts.push(m.text);
  clearTimeout(p.timer);
  p.timer = setTimeout(() => { waPending.delete(m.chatId); waQueue = waQueue.then(() => waHandle(m.chatId, p)).catch((e) => log('[wa]', e.message)); }, 6000);
  waPending.set(m.chatId, p);
}
// ---------- how the user writes on WhatsApp (for drafts that read like them) ----------
// Their own sent messages from recent chats, refreshed every 12 h; what Hana sent for them is left out.
const store = require('./store');
const styleFile = path.join(DIR, 'data', 'wa-style.json');
const sentFile = path.join(DIR, 'data', 'wa-sent-by-hana.json');
let waStyle = store.read(styleFile) || { updated: 0, samples: [] };
let hanaSent = store.read(sentFile) || [];
const noteHanaSent = (text) => { hanaSent = [...hanaSent, ...String(text).split(' / ').map((t) => t.trim())].slice(-300); store.write(sentFile, hanaSent); };
async function refreshStyle(force) {
  if (!force && Date.now() - waStyle.updated < 12 * 3600 * 1000) return;
  try {
    const sent = new Set(hanaSent);
    const samples = await wa.myStyle({ skip: (t) => sent.has(t) });
    if (!samples.length) return;
    waStyle = { updated: Date.now(), samples: samples.slice(-600) };
    store.write(styleFile, waStyle);
    log('[wa] style samples:', waStyle.samples.length);
  } catch (e) { log('[wa] style', e.message); }
}
setInterval(() => { if (wa.getState().status === 'ready') refreshStyle(); }, 3600 * 1000).unref();
const styleFor = (chatId) => ({
  same: waStyle.samples.filter((m) => m.chatId === chatId).map((m) => m.text),
  other: waStyle.samples.filter((m) => m.chatId !== chatId).map((m) => m.text),
});
// A draft may be several bubbles ("a / b"): sent as separate messages, like the user does.
async function waSendDraft(chatId, draft) {
  for (const part of String(draft).split(' / ').map((t) => t.trim()).filter(Boolean)) await wa.send(chatId, part);
  noteHanaSent(draft);
}

async function waHandle(chatId, p) {
  const c = waCfg();
  const said = p.texts.join(' / ').slice(0, 500);
  if (!p.saved) { await discord.dm(`💬 WA dari ${p.name} (gak ada di kontak): "${said}"`); return; }
  await refreshStyle();
  const conversation = await wa.recent(chatId, 25).catch(() => []);
  const draft = await brain.draftReply({ name: p.name, conversation, style: styleFor(chatId) });
  const auto = c.autoReply.some((n) => n && p.name.toLowerCase().includes(String(n).toLowerCase()));
  if (!draft) {
    const paused = !usage.allows('whatsapp') ? ' (draft balasan dijeda, budget AI hari ini habis)' : '';
    await discord.dm(`💬 WA dari ${p.name}: "${said}"${paused}`);
    return;
  }
  if (auto) {
    await waSendDraft(chatId, draft).catch((e) => log('[wa] send', e.message));
    await discord.dm(`💬 WA dari ${p.name}: "${said}"\nAku udah bales: "${draft}"`);
    return;
  }
  const yes = await discord.askOwner(`WA dari ${p.name}: "${said}"\nBales: "${draft}"?`, 10 * 60000);
  if (!yes) return;
  try { await waSendDraft(chatId, draft); await discord.dm('Udah aku kirim.'); }
  catch (e) { await discord.dm(`Gagal kirim: ${e.message}`); }
}
if (waCfg().enabled) waRun();
// WhatsApp sometimes hangs in "connecting"/"starting" after a restart: past 5 minutes, start it again
// (at most once per 15 minutes). A QR waiting for a scan is not a hang.
let waStuckSince = 0, waLastKick = 0;
setInterval(async () => {
  const st = wa.getState().status;
  if (!waCfg().enabled || st === 'ready' || st === 'qr' || st === 'off') { waStuckSince = 0; return; }
  if (!waStuckSince) { waStuckSince = Date.now(); return; }
  if (Date.now() - waStuckSince < 5 * 60000 || Date.now() - waLastKick < 15 * 60000) return;
  waLastKick = Date.now(); waStuckSince = 0;
  log(`[wa] stuck in "${st}" for 5 min: starting it again`);
  await wa.stop().catch(() => {});
  waRun();
}, 30000).unref();

// ---------- Google Calendar reminders ----------
const gc = { reminders: true, remindMinutes: 10, mailPrivacy: true, mailHide: [], ...(config.google || {}) };
google.configure(gc);
if (gc.reminders && google.isConnected()) google.startReminders(remindUser, { leadMin: gc.remindMinutes });

relay.start({ dir: DIR, port: Number(process.env.DESKPET_RELAY_PORT) || 8787, token: process.env.DESKPET_RELAY_TOKEN, logger: log, connected: () => { sync.connected(); watchdog?.pcConnected(); } });

log(`[server] Desk Pet server mode (${config.characters[config.character].name}), data in ${DIR}`);
const quit = async () => { log('[server] stopping'); watchdog?.stopped(); await wa.stop().catch(() => {}); await discord.stop?.().catch(() => {}); process.exit(0); };
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
process.on('unhandledRejection', (e) => log('[server] unhandled', e?.message || e));
