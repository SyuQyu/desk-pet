// Server side of the PC relay. The Desk Pet app on the user's PC connects here (main/relay-client.js), so
// the server can hand it PC things asked for in Discord: open apps, media keys, look at the screen,
// screenshots. TLS with the server's own certificate (the PC pins it) plus a shared token in both .env files.
// One PC at a time; a newer connection replaces the old one.
const fs = require('fs');
const https = require('https');
const crypto = require('crypto');
const path = require('path');

let pc = null; // { ws, name, since }
const waiting = new Map(); // id -> { resolve, timer }
let log = console.log;
let onConnect = () => {};
const handlers = {}; // type -> fn(msg) for messages the PC starts (sync, reminders to DM)

const same = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

function start({ dir, port = 8787, token, logger, connected: onConn }) {
  if (logger) log = logger;
  if (onConn) onConnect = onConn;
  if (!token || token.length < 24) { log('[relay] off: DESKPET_RELAY_TOKEN missing or too short'); return null; }
  const certDir = path.join(dir, 'relay');
  let key, cert;
  try { key = fs.readFileSync(path.join(certDir, 'key.pem')); cert = fs.readFileSync(path.join(certDir, 'cert.pem')); }
  catch { log(`[relay] off: no certificate in ${certDir}`); return null; }
  const { WebSocketServer } = require('ws');
  const server = https.createServer({ key, cert }, (_req, res) => { res.writeHead(404); res.end(); });
  const wss = new WebSocketServer({
    server, maxPayload: 16 * 1024 * 1024,
    verifyClient: ({ req }, done) => {
      const ok = same(String(req.headers.authorization || ''), `Bearer ${token}`);
      if (!ok) log('[relay] refused a connection (bad token) from', req.socket.remoteAddress);
      done(ok, 401);
    },
  });
  wss.on('connection', (ws, req) => {
    if (pc) try { pc.ws.close(4000, 'replaced'); } catch {}
    pc = { ws, name: String(req.headers['x-pc-name'] || 'PC').slice(0, 40), since: Date.now(), alive: true };
    const me = pc;
    log(`[relay] PC connected: ${pc.name}`);
    setTimeout(() => { if (pc === me) onConnect(); }, 200);
    ws.on('pong', () => { me.alive = true; });
    ws.on('message', (data) => {
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (m.type && handlers[m.type]) { try { handlers[m.type](m); } catch (err) { log('[relay]', m.type, err.message); } return; }
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id); clearTimeout(w.timer);
      w.resolve(m);
    });
    ws.on('close', () => {
      if (pc === me) { pc = null; log('[relay] PC disconnected'); }
    });
  });
  // Dead connections (PC asleep, network gone) are noticed within a minute.
  setInterval(() => {
    if (!pc) return;
    if (!pc.alive) { try { pc.ws.terminate(); } catch {} return; }
    pc.alive = false;
    try { pc.ws.ping(); } catch {}
  }, 30000).unref();
  server.listen(port, () => log(`[relay] listening on ${port}`));
  return server;
}

const connected = () => !!pc && pc.ws.readyState === 1;

// Ask the PC something and wait for its answer (null when it isn't there or doesn't answer in time).
function request(msg, ms = 90000) {
  if (!connected()) return Promise.resolve(null);
  const id = crypto.randomBytes(8).toString('hex');
  return new Promise((resolve) => {
    const timer = setTimeout(() => { waiting.delete(id); resolve(null); }, ms);
    waiting.set(id, { resolve, timer });
    pc.ws.send(JSON.stringify({ ...msg, id }));
  });
}
// Tell the PC something, no answer expected. False when it isn't connected.
function send(msg) {
  if (!connected()) return false;
  pc.ws.send(JSON.stringify(msg));
  return true;
}
const on = (type, fn) => { handlers[type] = fn; };

// Run a tool on the PC. Resolves { result, image? (base64 jpeg) }.
async function call(name, args, userText, ms = 90000, via = 'discord') {
  if (!connected()) return { result: 'Failed: the Desk Pet app on the PC is not running (or not connected), so PC things can\'t be done right now.' };
  return (await request({ type: 'tool', name, args, via, userText: String(userText || '').slice(0, 500) }, ms)) || { result: 'Failed: the PC did not answer in time.' };
}

module.exports = { start, connected, call, request, send, on, pcName: () => pc?.name || null };
