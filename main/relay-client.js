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
const { USER_DIR, ui } = require('./context');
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
  sock.on('open', () => { retryMs = 5000; state.status = 'connected'; state.error = null; console.log('[relay] connected to the server'); sync?.connected(); });
  sock.on('message', (data) => handle(sock, data).catch((err) => console.error('[relay]', err.message)));
  sock.on('error', (err) => { state.error = err.message; });
  sock.on('close', (code) => {
    if (ws === sock) ws = null;
    state.status = 'off';
    if (stopped || code === 4000) return; // replaced by another connection from this PC: let that one be
    timer = setTimeout(() => connect(url, token, ca), retryMs);
    retryMs = Math.min(retryMs * 2, 120000);
  });
}

async function handle(sock, data) {
  let m;
  try { m = JSON.parse(data); } catch { return; }
  if (sync?.handle(m)) return;
  // A reminder from the server (Discord timer, calendar): ring here if the user is at the PC, else it DMs.
  if (m.type === 'remind' && m.id) {
    const here = powerMonitor.getSystemIdleTime() < AWAY_S;
    if (here) petRemind(String(m.text || ''));
    sock.send(JSON.stringify({ id: m.id, shown: here }));
    return;
  }
  if (m.type !== 'tool' || !m.id || !m.name) return;
  let image = null;
  const ctx = {
    remote: 'discord',
    userText: m.userText,
    confirm: async () => true, // already a Yes in Discord (actions.execute on the server asked first)
    remind: (text) => petRemind(text),
    status() {},
    focus: actionCtx.focus,
    sendImage: async (buf) => { image = buf.toString('base64'); },
  };
  note(`Dari Discord: ${m.name.replace(/_/g, ' ')}`);
  const result = await actions.execute(m.name, m.args || {}, ctx);
  sock.send(JSON.stringify({ id: m.id, result: String(result), image }));
}

// A reminder that rang on the PC while the user is away: also a Discord DM through the server.
function awayDm(text) {
  if (!isOpen() || powerMonitor.getSystemIdleTime() < AWAY_S) return false;
  return send({ type: 'dm', text: String(text) });
}
const configured = () => !!(process.env.DESKPET_RELAY_URL && process.env.DESKPET_RELAY_TOKEN);

function stop() { stopped = true; clearTimeout(timer); try { ws?.close(); } catch {} ws = null; state.status = 'off'; }

module.exports = { start, stop, awayDm, configured, getState: () => ({ ...state }) };
