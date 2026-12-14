// WhatsApp through whatsapp-web.js (an unofficial WhatsApp Web client driven by your installed Chrome/Edge).
// Login is a QR scan shown in Settings; the session is kept in <userDir>/wa-session so it survives restarts.
// Nothing is ever sent without the user's yes, except to contacts they put on the auto-reply list.
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const wawatch = require('./wawatch');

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
let handlers = { status() {}, message() {} };
let readyAt = Infinity; // ms; messages sent before WhatsApp connected are old news (synced backlog)
const chatsById = new Map(); // chatId -> { name, lastFrom }

function setState(patch) { state = { ...state, ...patch }; handlers.status(state); }

async function start(userDir, on) {
  handlers = { ...handlers, ...on };
  wawatch.init(userDir);
  if (client) return state;
  readyAt = Infinity;
  const exe = BROWSERS.find((p) => p && fs.existsSync(p));
  if (!exe) { setState({ status: 'error', error: 'Chrome or Edge is needed for WhatsApp.' }); return state; }
  const { Client, LocalAuth } = require('whatsapp-web.js');
  client = new Client({
    authStrategy: new LocalAuth({ dataPath: path.join(userDir, 'wa-session') }),
    puppeteer: { executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'] },
  });
  setState({ status: 'starting', qr: null, error: null, loggedOut: false });
  client.on('qr', async (qr) => setState({ status: 'qr', qr: await QRCode.toDataURL(qr, { margin: 1, width: 260 }) }));
  client.on('authenticated', () => setState({ status: 'connecting', qr: null }));
  client.on('ready', () => { readyAt = Date.now(); }); // listeners run in order: this one first
  client.on('ready', () => setState({ status: 'ready', qr: null, me: client.info?.pushname || client.info?.wid?.user || null }));
  client.on('auth_failure', (m) => setState({ status: 'error', error: `Login failed: ${m}` }));
  // Logged out (or the old session refused): close this browser for good, or it keeps making QRs nobody can
  // use. state.loggedOut tells the caller a fresh start (new QR) is needed.
  client.on('disconnected', (r) => {
    console.log('[wa] disconnected:', r);
    const old = client; client = null;
    setState({ status: 'off', qr: null, error: r === 'LOGOUT' ? null : `Disconnected: ${r}`, loggedOut: r === 'LOGOUT' });
    old?.destroy().catch(() => {});
  });
  client.on('message', async (msg) => {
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
        wawatch.note(rule, { name, text: msg.type === 'chat' ? msg.body : `[${msg.type}]${msg.body ? ` ${msg.body}` : ''}`, at: msg.timestamp * 1000 });
        if (rule.delete) await msg.delete(false).catch((e) => console.error('[wa] watch delete', e.message));
        console.log('[wa] watched message noted', rule.delete ? 'and deleted' : '');
        return;
      }
      if (chat.isMuted || chat.archived) return;
      handlers.message({
        chatId: chat.id._serialized, name, isGroup: chat.isGroup, groupName: chat.isGroup ? chat.name : null,
        text: msg.type === 'chat' ? msg.body : `[${msg.type}]`, number, saved,
      });
    } catch (err) { console.error('[wa] message', err.message); }
  });
  client.initialize().catch((err) => { setState({ status: 'error', error: err.message }); client = null; });
  return state;
}

// Message types worth telling the user about.
const CONTENT = new Set(['chat', 'image', 'video', 'audio', 'ptt', 'document', 'sticker', 'location', 'vcard', 'multi_vcard', 'poll_creation']);

async function stop() { try { await client?.destroy(); } catch {} client = null; setState({ status: 'off', qr: null }); }
async function logout() { try { await client?.logout(); } catch {} await stop(); }

async function send(chatId, text) {
  if (state.status !== 'ready') throw new Error('WhatsApp is not connected');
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

// Unread chats with their newest messages, for "ada WA masuk?".
async function unread(max = 6) {
  if (state.status !== 'ready') throw new Error('WhatsApp is not connected');
  const chats = (await client.getChats()).filter((c) => c.unreadCount > 0 && !c.archived).slice(0, max);
  const out = [];
  for (const c of chats) {
    const msgs = await c.fetchMessages({ limit: Math.min(c.unreadCount, 5) });
    out.push({ name: c.name, isGroup: c.isGroup, unread: c.unreadCount,
      messages: msgs.filter((m) => !m.fromMe).map((m) => (m.type === 'chat' ? m.body : `[${m.type}]`)) });
  }
  return out;
}

// Recent conversation with one chat, so a drafted reply fits what was said.
async function recent(chatId, limit = 8) {
  if (state.status !== 'ready') return [];
  const chat = await client.getChatById(chatId);
  const msgs = await chat.fetchMessages({ limit });
  return msgs.map((m) => ({ fromMe: m.fromMe, at: (m.timestamp || 0) * 1000, author: m.author || null, text: m.type === 'chat' ? m.body : `[${m.type}]` }));
}

// How the user writes: their own text messages from their most recent chats (not groups first), newest last.
// For style only: drafted replies copy their slang, spelling and length. skip(text) leaves out ones Hana sent.
async function myStyle({ chats = 25, per = 40, skip = () => false } = {}) {
  if (state.status !== 'ready') return [];
  const list = (await client.getChats()).filter((c) => !c.archived).sort((a, b) => (a.isGroup - b.isGroup) || ((b.timestamp || 0) - (a.timestamp || 0))).slice(0, chats);
  const out = [];
  for (const c of list) {
    let msgs = [];
    try { msgs = await c.fetchMessages({ limit: per }); } catch { continue; }
    for (const m of msgs) {
      const t = String(m.body || '').trim();
      if (!m.fromMe || m.type !== 'chat' || !t || t.length > 300 || /^https?:\/\/\S+$/.test(t) || skip(t)) continue;
      out.push({ chatId: c.id._serialized, at: (m.timestamp || 0) * 1000, text: t });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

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
  return msgs.map((m) => (m.type === 'chat' ? m.body : `[${m.type}]`));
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

module.exports = { start, stop, logout, send, findChat, unread, recent, myStyle, mine, deleteMine, deleteChat, getState: () => state, BROWSERS };
