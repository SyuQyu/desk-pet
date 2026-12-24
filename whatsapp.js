// WhatsApp through whatsapp-web.js (an unofficial WhatsApp Web client driven by your installed Chrome/Edge).
// Login is a QR scan shown in Settings; the session is kept in <userDir>/wa-session so it survives restarts.
// Nothing is ever sent without the user's yes, except to contacts they put on the auto-reply list.
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const wawatch = require('./wawatch');
const persona = require('./wapersona');
const store = require('./store');

const BROWSERS = [
  process.env.CHROME_PATH || '',
  '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

let client = null, state = { status: 'off', qr: null, me: null, error: null };
let handlers = { status() {}, message() {}, mine() {}, hear: null };
let readyAt = Infinity; // ms; messages sent before WhatsApp connected are old news (synced backlog)
const chatsById = new Map(); // chatId -> { name, lastFrom }

function setState(patch) { state = { ...state, ...patch }; watch(state.status); handlers.status(state); }

// Now and then WhatsApp Web is logged in and synced, but the library never says "ready" (it waits for an answer of
// the page that doesn't come) and nothing works until a restart. So it is restarted here, a few times at most.
// Connecting normally takes 3-4 s. "Starting" gets long: after a new login WhatsApp first downloads the chats, and
// closing it in the middle of that can break the login.
const PATIENCE = { starting: 15 * 60000, connecting: 45000 };
let stallTimer = null, stalls = 0;
function watch(status) {
  clearTimeout(stallTimer); stallTimer = null;
  if (status === 'ready') stalls = 0;
  if (!PATIENCE[status]) return;
  stallTimer = setTimeout(async () => {
    const old = client;
    if (!old || state.status !== status) return;
    if (++stalls > 4) { stalls = 0; await quit(old); setState({ status: 'error', error: 'WhatsApp keeps getting stuck while connecting.' }); return; }
    console.log(`[wa] stuck at "${status}", starting it again (${stalls})`);
    await quit(old);
    if (again && !client) start(...again).catch((e) => console.error('[wa]', e.message));
  }, PATIENCE[status]);
  stallTimer.unref?.();
}
// The library now hooks some twenty functions into the page, and puppeteer waits for every frame each time. WhatsApp
// has small iframes that come and go in that moment, and waiting for one that just went away never ends. Only the
// page itself matters here, so that is the only frame puppeteer gets to see.
function mainFrameOnly(page) {
  try { const fm = page.mainFrame()._frameManager; if (typeof fm.frames === 'function') fm.frames = () => [fm.mainFrame()]; } catch {}
}
// ---------- voice notes ----------
// Turned into text once and kept with the message's id, so answers, drafts and searches can use what was said.
// handlers.hear(buffer, mime) -> { text } does the listening (voice.js); without it a voice note stays "[ptt]".
const VOICE = new Set(['ptt', 'audio']), VOICE_MAX_S = 20 * 60, VOICE_KEPT = 400;
let heardFile = null, heard = {}; // id -> { text, at, chat, from, s }
const hearing = new Map(); // id -> promise
const clock = (s) => `${Math.floor((Number(s) || 0) / 60)}:${String(Math.round(Number(s) || 0) % 60).padStart(2, '0')}`;
const voiceLine = (h) => `[voice note ${clock(h.s)}] ${h.text || '(nothing understandable was said)'}`;
// The text of any message as she reads it.
function textOf(m) {
  if (m.type === 'chat') return m.body;
  const h = VOICE.has(m.type) && heard[m.id?._serialized];
  return h ? voiceLine(h) : VOICE.has(m.type) ? `[voice note ${clock(m.duration)}, not listened to]` : `[${m.type}]${m.type === 'document' && m.body ? ` ${m.body}` : ''}`;
}
function hearVoice(msg, { chat = '', from = '' } = {}) {
  const id = msg.id?._serialized;
  if (!id || !VOICE.has(msg.type) || !handlers.hear) return Promise.resolve(null);
  if (heard[id]) return Promise.resolve(heard[id]);
  if (hearing.has(id)) return hearing.get(id);
  const job = (async () => {
    try {
      if (Number(msg.duration) > VOICE_MAX_S) return null;
      const media = await msg.downloadMedia();
      if (!media?.data) return null;
      const r = await handlers.hear(Buffer.from(media.data, 'base64'), String(media.mimetype || 'audio/ogg').split(';')[0]);
      const h = { text: String(r?.text || '').slice(0, 12000), at: (msg.timestamp || 0) * 1000, chat, from, s: Number(msg.duration) || 0 };
      heard[id] = h;
      const ids = Object.keys(heard);
      if (ids.length > VOICE_KEPT) for (const k of ids.sort((a, b) => heard[a].at - heard[b].at).slice(0, ids.length - VOICE_KEPT)) delete heard[k];
      store.write(heardFile, heard);
      return h;
    } catch (e) { console.error('[wa] voice note', e.message); return null; } finally { hearing.delete(id); }
  })();
  hearing.set(id, job);
  return job;
}

// Closes a browser that may not answer any more.
async function quit(c) {
  if (client === c) client = null;
  // Killed only when it doesn't close by itself: a browser killed while it is saving can lose the login.
  const closed = await Promise.race([Promise.resolve(c.destroy()).then(() => true, () => false), new Promise((r) => setTimeout(r, 20000))]);
  if (!closed) try { c.pupBrowser?.process()?.kill('SIGKILL'); } catch {}
}
let again = null; // the arguments of the last start()

async function start(userDir, on) {
  handlers = { ...handlers, ...on };
  again = [userDir, on];
  wawatch.init(userDir);
  persona.init(userDir);
  heardFile = path.join(userDir, 'data', 'wa-voice.json');
  heard = store.read(heardFile) || {};
  if (client) return state;
  readyAt = Infinity;
  const exe = BROWSERS.find((p) => p && fs.existsSync(p));
  if (!exe) { setState({ status: 'error', error: 'Chrome or Edge is needed for WhatsApp.' }); return state; }
  const { Client, LocalAuth } = require('whatsapp-web.js');
  client = new Client({
    authStrategy: new LocalAuth({ dataPath: path.join(userDir, 'wa-session') }),
    puppeteer: { executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] },
  });
  const self = client, on1 = (event, fn) => self.on(event, (...a) => { if (client === self) return fn(...a); }); // one that was given up says nothing any more
  setState({ status: 'starting', qr: null, error: null, loggedOut: false });
  on1('qr', async (qr) => setState({ status: 'qr', qr: await QRCode.toDataURL(qr, { margin: 1, width: 260 }) }));
  on1('authenticated', () => { mainFrameOnly(self.pupPage); setState({ status: 'connecting', qr: null }); });
  on1('ready', () => { readyAt = Date.now(); }); // listeners run in order: this one first
  on1('ready', () => setState({ status: 'ready', qr: null, me: client.info?.pushname || client.info?.wid?.user || null }));
  self.on('loading_screen', () => { if (client === self && state.status === 'starting') watch('starting'); }); // still downloading: start counting again
  on1('auth_failure', (m) => setState({ status: 'error', error: `Login failed: ${m}` }));
  // Logged out (or the old session refused): close this browser for good, or it keeps making QRs nobody can
  // use. state.loggedOut tells the caller a fresh start (new QR) is needed.
  on1('disconnected', (r) => {
    console.log('[wa] disconnected:', r);
    const old = client; client = null;
    setState({ status: 'off', qr: null, error: r === 'LOGOUT' ? null : `Disconnected: ${r}`, loggedOut: r === 'LOGOUT' });
    old?.destroy().catch(() => {});
  });
  on1('message', async (msg) => {
    try {
      if (msg.fromMe || msg.isStatus || msg.from === 'status@broadcast') return;
      // Backlog synced on connect (written while the app was closed): skip it, only new messages count.
      if (!msg.timestamp || msg.timestamp * 1000 < Math.min(readyAt, Date.now()) - 60000) return;
      // Only real messages from people: no channels, broadcasts, system notices, calls or empty texts.
      if (/@(newsletter|broadcast)$/.test(msg.from) || !CONTENT.has(msg.type)) return;
      if (msg.type === 'chat' && !String(msg.body || '').trim()) return;
      const chat = await msg.getChat();
      const contact = await msg.getContact();
      const saved = !!contact.isMyContact;
      // Saved name first. Someone not in the contacts shows as their WhatsApp name (~Name) or number;
      // a hidden-number id (@lid) has no real number to show.
      const number = /@lid$/.test(contact.id?._serialized || msg.from) ? null : contact.number;
      const name = contact.name || (contact.pushname ? `~${contact.pushname}` : number ? `+${number}` : 'nomor gak dikenal');
      chatsById.set(chat.id._serialized, { name, isGroup: chat.isGroup });
      // Watched sender ("catat aja terus hapus"): into the notes, not announced; deleted on this account if asked.
      // Checked before the mute/archive skip, so a muted chat is still watched. A person's rule covers their own
      // chat with the user; in a group only a rule naming the group itself applies.
      const rule = chat.isGroup ? wawatch.match({ name: '', number: null, groupName: chat.name })
        : wawatch.match({ name: contact.name || contact.pushname || name, number });
      if (rule) {
        wawatch.note(rule, { name, text: VOICE.has(msg.type) ? (await hearVoice(msg, { chat: chat.name, from: name }), textOf(msg)) : msg.type === 'chat' ? msg.body : `[${msg.type}]${msg.body ? ` ${msg.body}` : ''}`, at: msg.timestamp * 1000 });
        if (rule.delete) await msg.delete(false).catch((e) => console.error('[wa] watch delete', e.message));
        console.log('[wa] watched message noted', rule.delete ? 'and deleted' : '');
        return;
      }
      if (chat.isMuted || chat.archived) return;
      handlers.message({
        chatId: chat.id._serialized, name, isGroup: chat.isGroup, groupName: chat.isGroup ? chat.name : null,
        text: textOf(msg), number, saved,
        // Only listened to when the caller wants this message (ignored groups are not).
        ...(VOICE.has(msg.type) ? { voice: { seconds: Number(msg.duration) || 0, hear: async () => { await hearVoice(msg, { chat: chat.name || name, from: name }); return textOf(msg); } } } : {}),
      });
    } catch (err) { console.error('[wa] message', err.message); }
  });
  // What the user types themselves on any of their devices (hers are skipped): wapersona.js learns from it.
  on1('message_create', async (msg) => {
    try {
      if (!msg.fromMe || msg.type !== 'chat' || persona.wasSent(msg.body) || !msg.timestamp || msg.timestamp * 1000 < readyAt - 60000) return;
      const chat = await msg.getChat();
      handlers.mine({ chatId: chat.id._serialized, name: chat.name, text: msg.body });
    } catch (err) { console.error('[wa] own message', err.message); }
  });
  self.initialize().catch((err) => { if (client !== self) return; setState({ status: 'error', error: err.message }); client = null; });
  return state;
}

// Message types worth telling the user about.
const CONTENT = new Set(['chat', 'image', 'video', 'audio', 'ptt', 'document', 'sticker', 'location', 'vcard', 'multi_vcard', 'poll_creation']);

async function stop() { again = null; stalls = 0; try { await client?.destroy(); } catch {} client = null; setState({ status: 'off', qr: null }); }
async function logout() { try { await client?.logout(); } catch {} await stop(); }

async function send(chatId, text) {
  if (state.status !== 'ready') throw new Error('WhatsApp is not connected');
  persona.noteSent(text); // written by her: not a sample of how the user writes
  await client.sendMessage(chatId, text);
}

// Find a chat by a spoken name ("Budi", "mama"): exact, then starts-with, then contains.
async function findChat(name) {
  if (state.status !== 'ready') throw new Error('WhatsApp is not connected');
  const n = String(name).toLowerCase().trim();
  const chats = await client.getChats();
  const score = (c) => {
    const t = (c.name || '').toLowerCase();
    return t === n ? 3 : t.startsWith(n) ? 2 : t.includes(n) ? 1 : 0;
  };
  const best = chats.map((c) => [score(c), c]).filter(([s]) => s > 0).sort((a, b) => b[0] - a[0])[0];
  return best ? { chatId: best[1].id._serialized, name: best[1].name, isGroup: best[1].isGroup } : null;
}

// Every chat with all of these words in its name, for people.js: more than one Andi has to be asked about.
async function findChats(words) {
  if (state.status !== 'ready') throw new Error('WhatsApp is not connected');
  const w = String(words).toLowerCase().split(/\s+/).filter(Boolean);
  return (await client.getChats()).filter((c) => w.length && w.every((x) => (c.name || '').toLowerCase().includes(x)))
    .map((c) => ({ chatId: c.id._serialized, name: c.name, isGroup: c.isGroup }));
}

// Unread chats with their newest messages, for "ada WA masuk?".
async function unread(max = 6) {
  if (state.status !== 'ready') throw new Error('WhatsApp is not connected');
  const chats = (await client.getChats()).filter((c) => c.unreadCount > 0 && !c.archived).slice(0, max);
  const out = [];
  for (const c of chats) {
    const msgs = await c.fetchMessages({ limit: Math.min(c.unreadCount, 5) });
    out.push({ name: c.name, isGroup: c.isGroup, unread: c.unreadCount,
      messages: await Promise.all(msgs.filter((m) => !m.fromMe).map(async (m) => { await hearVoice(m, { chat: c.name }); return textOf(m); })) });
  }
  return out;
}

// Recent conversation with one chat, so a drafted reply fits what was said. hear = how many of the newest voice
// notes are listened to now if they weren't yet.
async function recent(chatId, limit = 8, { hear = 0 } = {}) {
  if (state.status !== 'ready') return [];
  const chat = await client.getChatById(chatId);
  const msgs = await chat.fetchMessages({ limit });
  if (hear) await Promise.all(msgs.filter((m) => VOICE.has(m.type)).slice(-hear).map((m) => hearVoice(m, { chat: chat.name })));
  return msgs.map((m) => ({ fromMe: m.fromMe, at: (m.timestamp || 0) * 1000, author: m.author || null, text: textOf(m) }));
}

const nameOf = async (chatId) => (state.status === 'ready' ? (await client.getChatById(chatId)).name : '') || 'seseorang';
// Messages with any of the words, in every chat (or one), newest first: WhatsApp's own search, plus the voice notes
// that were turned into text. [{ chat, from, fromMe, at, text }]
async function search(words, { chatId = null, since = 0, max = 15 } = {}) {
  if (state.status !== 'ready') throw new Error('WhatsApp is not connected');
  const names = new Map((await client.getChats()).map((c) => [c.id._serialized, c.name])), out = new Map();
  for (const w of words) {
    for (const m of await client.searchMessages(w, { limit: 40, page: 1, ...(chatId ? { chatId } : {}) }) || []) {
      const at = (m.timestamp || 0) * 1000, id = m.id?._serialized;
      if (at < since || m.type === 'revoked' || out.has(id)) continue;
      const chat = m.id?.remote?._serialized || m.id?.remote || (m.fromMe ? m.to : m.from);
      out.set(id, { chat: names.get(chat) || '', from: m._data?.notifyName || '', fromMe: m.fromMe, at, text: String(m.body || textOf(m)) });
    }
  }
  const only = chatId ? names.get(chatId) : null;
  for (const [id, h] of Object.entries(heard)) {
    if (out.has(id) || h.at < since || (only && h.chat !== only) || !words.some((w) => h.text.toLowerCase().includes(w.toLowerCase()))) continue;
    out.set(id, { chat: h.chat, from: h.from, fromMe: false, at: h.at, text: voiceLine(h) });
  }
  return [...out.values()].sort((a, b) => b.at - a.at).slice(0, max);
}

// How the user writes, from their most recent chats (not groups first), oldest first:
//   samples = their own text messages; pairs = what the other person said -> what they answered (bubbles sent
// in a row joined with " / "). For style only (wapersona.js). skip(text) leaves out what Hana sent for them.
async function myStyle({ chats = 25, per = 40, deep = 10, skip = () => false } = {}) {
  if (state.status !== 'ready') return { samples: [], pairs: [] };
  const list = (await client.getChats()).filter((c) => !c.archived).sort((a, b) => (a.isGroup - b.isGroup) || ((b.timestamp || 0) - (a.timestamp || 0))).slice(0, chats);
  const samples = [], pairs = [];
  for (const [n, c] of list.entries()) {
    let msgs = [];
    try { msgs = await c.fetchMessages({ limit: n < deep ? per * 4 : per }); } catch { continue; }
    const chatId = c.id._serialized;
    for (const m of msgs) {
      const t = String(m.body || '').trim();
      if (!m.fromMe || m.type !== 'chat' || !t || t.length > 300 || /^https?:\/\/\S+$/.test(t) || skip(t)) continue;
      samples.push({ chatId, at: (m.timestamp || 0) * 1000, text: t });
    }
    if (!c.isGroup) for (const p of answers(msgs, skip)) pairs.push({ chatId, ...p });
  }
  const old = (a, b) => a.at - b.at;
  return { samples: samples.sort(old), pairs: pairs.sort(old) };
}
// Turns of one chat: their messages in a row, then the user's in a row within 12 hours.
function answers(msgs, skip = () => false) {
  const out = [];
  let them = [], me = [], at = 0;
  const close = () => { if (them.length && me.length) out.push({ them: them.slice(-4).join(' / ').slice(0, 300), me: me.slice(0, 5).join(' / ').slice(0, 300), at }); };
  for (const m of msgs) {
    const t = m.type === 'chat' ? String(m.body || '').replace(/\s+/g, ' ').trim() : `[${m.type}]`;
    if (!t) continue;
    const when = (m.timestamp || 0) * 1000;
    if (!m.fromMe) { if (me.length) { close(); them = []; me = []; } them.push(t); at = when; continue; }
    if (m.type !== 'chat' || skip(t) || /https?:\/\//.test(t) || when - at > 12 * 3600000) continue;
    me.push(t);
  }
  close();
  return out;
}

// Chats where a saved contact wrote last, 2 to 48 hours ago, and it reads like it wants an answer.
async function waiting(max = 6) {
  if (state.status !== 'ready') return [];
  const now = Date.now(), out = [];
  for (const c of await client.getChats()) {
    const m = c.lastMessage;
    if (!m || m.fromMe || c.isGroup || c.archived || c.isMuted || m.type !== 'chat') continue;
    const age = now - (m.timestamp || 0) * 1000;
    if (age < 2 * 3600000 || age > 48 * 3600000 || !ASKS.test(m.body || '')) continue;
    out.push({ chatId: c.id._serialized, name: c.name, at: m.timestamp * 1000, text: m.body });
    if (out.length >= max) break;
  }
  return out;
}
const ASKS = /\?|\b(gimana|kapan|dimana|di mana|berapa|bisa (gak|ga|nggak)|jadi (gak|ga|nggak)|tolong|kabarin|bales|jawab|please|pls|can you|could you|let me know)\b/i;

// The user's own recent messages in a chat, newest last: the last `count`, or those containing `contains`.
async function mine(chatId, { count = 1, contains = '' } = {}) {
  if (state.status !== 'ready') throw new Error('WhatsApp is not connected');
  const chat = await client.getChatById(chatId);
  const needle = String(contains || '').toLowerCase().trim();
  const msgs = (await chat.fetchMessages({ limit: 60 }))
    .filter((m) => m.fromMe && m.type !== 'revoked' && (!needle || String(m.body || '').toLowerCase().includes(needle)));
  return msgs.slice(-Math.max(1, Math.min(10, Number(count) || 1)));
}
// Delete those messages: for everyone when WhatsApp still allows it, otherwise only on this account.
async function deleteMine(chatId, opts) {
  const msgs = await mine(chatId, opts);
  for (const m of msgs) await m.delete(opts?.everyone !== false);
  return msgs.map(textOf);
}

// The whole conversation with one chat, on the user's WhatsApp: clear = empty it but keep the chat in the list,
// otherwise delete the chat too. Other people's phones keep their copy (WhatsApp can't remove that).
async function deleteChat(chatId, { clear = false } = {}) {
  if (state.status !== 'ready') throw new Error('WhatsApp is not connected');
  const chat = await client.getChatById(chatId);
  const ok = clear ? await chat.clearMessages() : await chat.delete();
  if (ok === false) throw new Error('WhatsApp refused');
  return true;
}

module.exports = { start, stop, logout, send, findChat, findChats, nameOf, unread, recent, search, waiting, answers, myStyle, mine, deleteMine, deleteChat, getState: () => state, BROWSERS };
