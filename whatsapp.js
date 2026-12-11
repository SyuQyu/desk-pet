// WhatsApp through whatsapp-web.js (an unofficial WhatsApp Web client driven by your installed Chrome/Edge).
// Login is a QR scan shown in Settings; the session is kept in <userDir>/wa-session so it survives restarts.
// Nothing is ever sent without the user's yes, except to contacts they put on the auto-reply list.
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');

const BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(process.env.LOCALAPPDATA || '', 'Google\\Chrome\\Application\\chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

let client = null, state = { status: 'off', qr: null, me: null, error: null };
let handlers = { status() {}, message() {} };
const chatsById = new Map(); // chatId -> { name, lastFrom }

function setState(patch) { state = { ...state, ...patch }; handlers.status(state); }

async function start(userDir, on) {
  handlers = { ...handlers, ...on };
  if (client) return state;
  const exe = BROWSERS.find((p) => fs.existsSync(p));
  if (!exe) { setState({ status: 'error', error: 'Chrome or Edge is needed for WhatsApp.' }); return state; }
  const { Client, LocalAuth } = require('whatsapp-web.js');
  client = new Client({
    authStrategy: new LocalAuth({ dataPath: path.join(userDir, 'wa-session') }),
    puppeteer: { executablePath: exe, headless: true, args: ['--no-sandbox', '--disable-gpu'] },
  });
  setState({ status: 'starting', qr: null, error: null });
  client.on('qr', async (qr) => setState({ status: 'qr', qr: await QRCode.toDataURL(qr, { margin: 1, width: 260 }) }));
  client.on('authenticated', () => setState({ status: 'connecting', qr: null }));
  client.on('ready', () => setState({ status: 'ready', qr: null, me: client.info?.pushname || client.info?.wid?.user || null }));
  client.on('auth_failure', (m) => setState({ status: 'error', error: `Login failed: ${m}` }));
  client.on('disconnected', (r) => { setState({ status: 'off', error: r === 'LOGOUT' ? null : `Disconnected: ${r}` }); client = null; });
  client.on('message', async (msg) => {
    try {
      if (msg.fromMe || msg.isStatus || msg.from === 'status@broadcast') return;
      const chat = await msg.getChat();
      const contact = await msg.getContact();
      const name = contact.name || contact.pushname || contact.number || 'Someone';
      chatsById.set(chat.id._serialized, { name, isGroup: chat.isGroup });
      handlers.message({
        chatId: chat.id._serialized, name, isGroup: chat.isGroup, groupName: chat.isGroup ? chat.name : null,
        text: msg.type === 'chat' ? msg.body : `[${msg.type}]`, number: contact.number,
      });
    } catch (err) { console.error('[wa] message', err.message); }
  });
  client.initialize().catch((err) => { setState({ status: 'error', error: err.message }); client = null; });
  return state;
}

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
  return msgs.map((m) => ({ fromMe: m.fromMe, text: m.type === 'chat' ? m.body : `[${m.type}]` }));
}

module.exports = { start, stop, logout, send, findChat, unread, recent, getState: () => state };
