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
const PC_TOOLS = new Set([...discord.PC_TOOLS, 'look_at_screen', 'pc_screenshot', 'focus_mode', 'habits_summary']
  .filter((n) => !/^spotify_/.test(n))); // Spotify works from here (Web API), music still plays on the PC
const serverOk = (name) => SERVER_TOOLS.has(name) || /^(tiktok|spotify)_/.test(name);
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
    const r = await relay.call(name, args, ctx.userText);
    if (r.image && ctx.sendImage) await ctx.sendImage(Buffer.from(r.image, 'base64'), 'screen.jpg');
    return String(r.result || 'Done.');
  },
};

brain.init(active(), DIR);
briefing.init({ getConfig: active, userDir: DIR, brain, whatsapp: wa });
google.init(DIR, { stateChanged: (s) => log('[google]', s.status || JSON.stringify(s)) });
briefing.registerSection('calendar', google.briefingSection);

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
    if (briefing.isRequest(text)) { const r = await briefing.run(); return { emotion: r.emotion, text: r.text }; }
    return brain.chat(text, { ...ctx, server: true, delegate });
  },
  blockTool,
  petNote() {}, petRemind() {},
  idleSeconds: () => 1e9, // the user is never "at the server": reminders always go to Discord
  focus: null,
});

// ---------- WhatsApp ----------
const waCfg = () => ({ enabled: false, notify: true, ignoreGroups: true, autoReply: [], ...(config.whatsapp || {}) });
const waPending = new Map();
let waQueue = Promise.resolve(), waQr = null, waQrSent = null, waQrAt = 0, waQrCount = 0;
async function waNotifyQr() {
  // The QR changes every ~20 s: one DM a minute at most, five in all, then wait for a restart.
  if (!waQr || waQr === waQrSent || Date.now() - waQrAt < 60000 || waQrCount >= 5) return;
  const qr = waQr, png = Buffer.from(qr.split(',')[1], 'base64');
  const sent = await discord.dmFile('WhatsApp di server minta login: buka WhatsApp di HP → Perangkat tertaut → Tautkan perangkat, terus scan QR ini (cepet ya, QR-nya cuma bentar).', png, 'whatsapp-qr.png').catch(() => false);
  if (sent) { waQrSent = qr; waQrAt = Date.now(); waQrCount++; }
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
async function waHandle(chatId, p) {
  const c = waCfg();
  const said = p.texts.join(' / ').slice(0, 500);
  if (!p.saved) { await discord.dm(`💬 WA dari ${p.name} (gak ada di kontak): "${said}"`); return; }
  const conversation = await wa.recent(chatId, 10).catch(() => []);
  const draft = await brain.draftReply({ name: p.name, conversation });
  const auto = c.autoReply.some((n) => n && p.name.toLowerCase().includes(String(n).toLowerCase()));
  if (!draft) {
    const paused = !usage.allows('whatsapp') ? ' (draft balasan dijeda, budget AI hari ini habis)' : '';
    await discord.dm(`💬 WA dari ${p.name}: "${said}"${paused}`);
    return;
  }
  if (auto) {
    await wa.send(chatId, draft).catch((e) => log('[wa] send', e.message));
    await discord.dm(`💬 WA dari ${p.name}: "${said}"\nAku udah bales: "${draft}"`);
    return;
  }
  const yes = await discord.askOwner(`WA dari ${p.name}: "${said}"\nBales: "${draft}"?`, 10 * 60000);
  if (!yes) return;
  try { await wa.send(chatId, draft); await discord.dm('Udah aku kirim.'); }
  catch (e) { await discord.dm(`Gagal kirim: ${e.message}`); }
}
if (waCfg().enabled) {
  wa.start(DIR, {
    status: (s) => {
      log('[wa]', s.status, s.me ? `as ${s.me}` : '', s.error || '');
      waQr = s.qr || null;
      if (s.status === 'ready') waQrCount = 0;
      if (waQr) waNotifyQr();
    },
    message: waIncoming,
  });
}

// ---------- Google Calendar reminders ----------
const gc = { reminders: true, remindMinutes: 10, mailPrivacy: true, mailHide: [], ...(config.google || {}) };
google.configure(gc);
if (gc.reminders && google.isConnected()) google.startReminders((text) => discord.dm(`⏰ ${text}`).catch(() => {}), { leadMin: gc.remindMinutes });

relay.start({ dir: DIR, port: Number(process.env.DESKPET_RELAY_PORT) || 8787, token: process.env.DESKPET_RELAY_TOKEN, logger: log });

log(`[server] Desk Pet server mode (${config.characters[config.character].name}), data in ${DIR}`);
const quit = async () => { log('[server] stopping'); await wa.stop().catch(() => {}); await discord.stop?.().catch(() => {}); process.exit(0); };
process.on('SIGINT', quit);
process.on('SIGTERM', quit);
process.on('unhandledRejection', (e) => log('[server] unhandled', e?.message || e));
