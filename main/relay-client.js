// PC side of the relay (server/relay.js): keeps a connection to Desk Pet's server mode on the VPS so things
// asked for in Discord that need this PC (open apps, media keys, look at the screen, screenshots) run here.
// Off unless .env has DESKPET_RELAY_URL and DESKPET_RELAY_TOKEN and data/relay-cert.pem holds the server's
// certificate (pinned: no other certificate is trusted for it). The user already said Yes in Discord.
const fs = require('fs');
const os = require('os');
const { powerMonitor } = require('electron');
const path = require('path');
const actions = require('../actions');
const focus = require('../focus');
const { USER_DIR, ui, onKeysSaved } = require('./context');
// Keys saved in Settings go to the server too (her brain runs there). Held until the relay is up.
let pendingKeys = null;
const pushKeys = () => { if (pendingKeys && send({ type: 'keys', keys: pendingKeys })) { console.log('[relay] keys sent to the server:', Object.keys(pendingKeys).join(', ')); pendingKeys = null; } };
onKeysSaved((keys) => { pendingKeys = { ...(pendingKeys || {}), ...keys }; pushKeys(); });
// A fresh Google login (Settings → Google) goes along too, the same way; held until the relay is up.
let googlePending = false;
function shareGoogle() { googlePending = true; pushGoogle(); }
function pushGoogle() {
  const token = googlePending && require('../google').exportToken();
  if (token && send({ type: 'google-token', token })) { googlePending = false; console.log('[relay] Google login sent to the server'); }
}
const { actionCtx, petRemind } = require('./chat');

let ws = null, retryMs = 5000, timer = null, stopped = false, sync = null;
const AWAY_S = 10 * 60; // idle this long = away from the PC: reminders go to Discord instead
const isOpen = () => ws?.readyState === 1;
const send = (m) => { if (!isOpen()) return false; ws.send(JSON.stringify(m)); return true; };
const state = { status: 'off', error: null };

function note(text) {
  if (!focus.isFocusing() && ui.win && !ui.win.isDestroyed()) ui.win.webContents.send('remote-note', text);
}

function start() {
  const url = process.env.DESKPET_RELAY_URL, token = process.env.DESKPET_RELAY_TOKEN;
  const certFile = path.join(USER_DIR, 'data', 'relay-cert.pem');
  if (!url || !token || !fs.existsSync(certFile)) return state;
  stopped = false;
  // Memory and chat history in step with the server (sync.js); Discord exchanges show up as "lewat Discord".
  if (!sync) sync = require('../sync').create({ dir: USER_DIR, send, otherVia: 'lewat Discord' });
  connect(url, token, fs.readFileSync(certFile));
  return state;
}

function connect(url, token, ca) {
  clearTimeout(timer);
  const WebSocket = require('ws');
  state.status = 'connecting';
  const sock = ws = new WebSocket(url, {
    ca, // only the server's own certificate
    checkServerIdentity: () => undefined, // it is pinned above; the IP has no public name
    headers: { authorization: `Bearer ${token}`, 'x-pc-name': os.hostname() },
    handshakeTimeout: 15000,
  });
  sock.on('open', () => { retryMs = 5000; state.status = 'connected'; state.error = null; console.log('[relay] connected to the server'); sync?.connected(); pushKeys(); pushGoogle(); setTimeout(() => require('./meeting').resume(), 3000); });
  sock.on('message', (data) => handle(sock, data).catch((err) => console.error('[relay]', err.message)));
  sock.on('error', (err) => { state.error = err.message; });
  sock.on('close', (code) => {
    if (ws === sock) ws = null;
    state.status = 'off';
    // A reply that was on its way is lost with the connection.
    for (const [id, c] of chats) { chats.delete(id); c.resolve({ emotion: 'sad', text: 'Koneksi ke server putus di tengah jalan. Coba bilang lagi ya.', error: true }); }
    if (stopped || code === 4000) return; // replaced by another connection from this PC: let that one be
    timer = setTimeout(() => connect(url, token, ca), retryMs);
    retryMs = Math.min(retryMs * 2, 120000);
  });
}

async function handle(sock, data) {
  let m;
  try { m = JSON.parse(data); } catch { return; }
  if (sync?.handle(m)) return;
  // The pet's conversation, held by the server: the reply streaming in, status lines, the end.
  if (m.type === 'chat-delta' || m.type === 'chat-ack' || m.type === 'chat-status' || m.type === 'chat-done') {
    const c = chats.get(m.id);
    if (!c) return;
    if (m.type === 'chat-delta') c.onDelta?.(String(m.d || ''));
    else if (m.type === 'chat-ack') c.onAck?.(String(m.text || ''));
    else if (m.type === 'chat-status') actionCtx.status(String(m.text || ''));
    else { chats.delete(m.id); c.resolve(m.reply || { emotion: 'sad', text: 'Server gak ngasih jawaban.', error: true }); }
    return;
  }
  // The server has no Google login (its own ran out): it gets the one made here, if there is one.
  if (m.type === 'google-need') { googlePending = true; pushGoogle(); return; }
  if (m.type === 'moment') { require('./presence').moment(String(m.what || '')); return; } // something for her Discord status, e.g. a long job is done
  if (m.type === 'meeting-done') { require('./meeting').remove(m.id); return; } // the minutes are written: nothing of it stays here
  // The server's nightly database backup: kept in data/backups, the newest 7.
  if (m.type === 'backup' && /^hana-\d{4}-\d{2}-\d{2}\.db$/.test(String(m.name || '')) && m.data) {
    const dir = path.join(USER_DIR, 'data', 'backups');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, m.name), Buffer.from(m.data, 'base64'));
    const all = fs.readdirSync(dir).filter((f) => /^hana-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
    for (const f of all.slice(0, Math.max(0, all.length - 7))) fs.unlinkSync(path.join(dir, f));
    console.log('[relay] backup saved:', m.name);
    return;
  }
  // The server asks the user something before an action: the pet's Yes/No bubble.
  if (m.type === 'confirm' && m.id) {
    const t0 = Date.now(), yes = await actionCtx.confirm(String(m.text || ''), 60000);
    sock.send(JSON.stringify({ id: m.id, yes: !!yes, silent: !yes && Date.now() - t0 > 59000 })); // silent: nobody pressed No, nobody was there
    return;
  }
  // The clipboard helper for a pet turn: the clipboard is here.
  if (m.type === 'clip' && m.id) {
    const { active } = require('./context');
    const reply = await require('../clipboard').run(m.clip || {}, actionCtx, { cfg: active() }).catch((e) => ({ emotion: 'sad', text: e.message, error: true }));
    sock.send(JSON.stringify({ id: m.id, reply }));
    return;
  }
  // A reminder from the server (Discord timer, calendar): ring here if the user is at the PC, else it DMs.
  if (m.type === 'remind' && m.id) {
    const here = powerMonitor.getSystemIdleTime() < AWAY_S;
    // note = something she brings up herself (agent.js): said calmly, and not during focus mode (then it's a DM).
    const shown = here && !(m.note && (focus.isFocusing() || !ui.win || ui.win.isDestroyed()));
    if (shown) { if (m.note) ui.win.webContents.send('wa-say', String(m.text || '')); else petRemind(String(m.text || '')); }
    sock.send(JSON.stringify({ id: m.id, shown }));
    return;
  }
  if (m.type !== 'tool' || !m.id || !m.name) return;
  let image = null, file = null;
  const ctx = {
    remote: m.via === 'pc' ? undefined : 'discord',
    userText: m.userText,
    confirm: async () => true, // already a Yes in Discord (actions.execute on the server asked first)
    remind: (text) => petRemind(text),
    status() {},
    focus: actionCtx.focus,
    voiceControl: actionCtx.voiceControl,
    petActivity: actionCtx.petActivity,
    meeting: actionCtx.meeting,
    discordStatus: actionCtx.discordStatus,
    sendImage: async (buf) => { image = buf.toString('base64'); },
    sendPcFile: async (buf, name) => { file = { name, data: buf.toString('base64') }; }, // pcfiles.js: only from the folders picked in Settings
  };
  if (m.via !== 'pc') note(`Dari Discord: ${m.name.replace(/_/g, ' ')}`);
  const result = await actions.execute(m.name, m.args || {}, ctx);
  sock.send(JSON.stringify({ id: m.id, result: String(result), image, ...(file ? { file } : {}) }));
}

// ---------- the pet's conversation on the server ----------
// One mind for the PC and Discord: every chat turn goes to the server's brain (memory, history, WhatsApp
// live there). PC tools, the Yes/No bubble and the clipboard come back here. Not connected = null, and
// the caller answers locally instead.
const chats = new Map(); // id -> { resolve, onDelta }
let chatSeq = 0;
function chat(text, { images, onDelta, onAck, signal } = {}) {
  if (!isOpen()) return null;
  const id = `c${Date.now().toString(36)}${++chatSeq}`;
  return new Promise((resolve) => {
    const timer = setTimeout(() => { if (chats.delete(id)) resolve({ emotion: 'sad', text: 'Server-nya kelamaan jawab. Coba lagi ya.', error: true }); }, 5 * 60000);
    chats.set(id, { onDelta, onAck, resolve: (r) => { clearTimeout(timer); resolve(r); } });
    signal?.addEventListener('abort', () => { send({ type: 'chat-cancel', id }); if (chats.delete(id)) { clearTimeout(timer); resolve({ emotion: 'neutral', text: '', error: true }); } });
    if (!send({ type: 'chat', id, text, images: images || [] })) { chats.delete(id); clearTimeout(timer); resolve(null); }
  });
}

// A reminder that rang on the PC while the user is away: also a Discord DM through the server.
function awayDm(text) {
  if (!isOpen() || powerMonitor.getSystemIdleTime() < AWAY_S) return false;
  return send({ type: 'dm', text: String(text) });
}
const configured = () => !!(process.env.DESKPET_RELAY_URL && process.env.DESKPET_RELAY_TOKEN);

function stop() { stopped = true; clearTimeout(timer); try { ws?.close(); } catch {} ws = null; state.status = 'off'; }

// The words of a recorded meeting: the server writes the minutes. False when it isn't connected (sent again later).
const sendMeeting = (m) => send({ type: 'meeting', meeting: m });

module.exports = { sendMeeting, shareGoogle, start, stop, awayDm, configured, chat, connected: isOpen, getState: () => ({ ...state }) };
