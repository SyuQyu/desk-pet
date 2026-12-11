// PC side of the relay (server/relay.js): keeps a connection to Desk Pet's server mode on the VPS so things
// asked for in Discord that need this PC (open apps, media keys, look at the screen, screenshots) run here.
// Off unless .env has DESKPET_RELAY_URL and DESKPET_RELAY_TOKEN and data/relay-cert.pem holds the server's
// certificate (pinned: no other certificate is trusted for it). The user already said Yes in Discord.
const fs = require('fs');
const os = require('os');
const path = require('path');
const actions = require('../actions');
const focus = require('../focus');
const { USER_DIR, ui } = require('./context');
const { actionCtx, petRemind } = require('./chat');

let ws = null, retryMs = 5000, timer = null, stopped = false;
const state = { status: 'off', error: null };

function note(text) {
  if (!focus.isFocusing() && ui.win && !ui.win.isDestroyed()) ui.win.webContents.send('remote-note', text);
}

function start() {
  const url = process.env.DESKPET_RELAY_URL, token = process.env.DESKPET_RELAY_TOKEN;
  const certFile = path.join(USER_DIR, 'data', 'relay-cert.pem');
  if (!url || !token || !fs.existsSync(certFile)) return state;
  stopped = false;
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
  sock.on('open', () => { retryMs = 5000; state.status = 'connected'; state.error = null; console.log('[relay] connected to the server'); });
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

function stop() { stopped = true; clearTimeout(timer); try { ws?.close(); } catch {} ws = null; state.status = 'off'; }

module.exports = { start, stop, getState: () => ({ ...state }) };
