// Keeps an eye on the server and tells the user in Discord when something breaks, and backs up her mind.
//   - WhatsApp down for 5 minutes (and back again), or logged out
//   - the server died without a clean stop (crash, out of memory, power) and systemd started it again
//   - disk or memory running low
//   - the daily database backup failing
// Each alert waits for Discord to be ready and is sent at most once per 6 hours per kind.
// Backups: data/hana.db copied every night at 03:00 (and on start if the last is over a day old) into
// backups/ on the server, 7 kept, and the newest sent to the PC over the relay, which keeps 7 too.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const COOLDOWN = 6 * 3600 * 1000;
const KEEP = 7;
let o = null; // { dir, log, dm, ready(), store, relay }
const lastSent = new Map();
const waiting = [];

function alert(kind, text) {
  const now = Date.now();
  if (now - (lastSent.get(kind) || 0) < COOLDOWN) return;
  lastSent.set(kind, now);
  o.log('[watchdog]', kind, text);
  if (o.ready()) o.dm(`⚠️ ${text}`).catch((e) => o.log('[watchdog] dm', e.message));
  else waiting.push(`⚠️ ${text}`);
}
function flush() { while (waiting.length && o.ready()) o.dm(waiting.shift()).catch(() => {}); }
const clock = (t = Date.now()) => new Date(t).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'short', timeStyle: 'short' });

// ---------- crash: no clean-stop mark from the last run ----------
function marks() {
  const f = path.join(o.dir, 'data', 'server-run.json');
  let last = {};
  try { last = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
  if (last.started && !last.stopped) alert('crash', `Server Hana mati mendadak (crash atau kehabisan memori) sekitar ${clock(last.alive || last.started)} dan barusan nyala lagi sendiri. Semuanya udah jalan lagi; cek \`journalctl -u desk-pet\` kalau keulang.`);
  const write = (patch) => { try { fs.writeFileSync(f, JSON.stringify({ ...last, ...patch })); last = { ...last, ...patch }; } catch {} };
  write({ started: Date.now(), stopped: null, alive: Date.now() });
  setInterval(() => write({ alive: Date.now() }), 60000).unref();
  return () => write({ stopped: Date.now() });
}

// ---------- WhatsApp ----------
let waDownSince = 0, waAlerted = false, waTimer = null;
function waState(s) {
  if (s.status === 'ready') {
    clearTimeout(waTimer); waTimer = null;
    if (waAlerted) { waAlerted = false; lastSent.delete('wa'); if (o.ready()) o.dm('✅ WhatsApp di server udah nyambung lagi.').catch(() => {}); }
    waDownSince = 0;
    return;
  }
  if (s.loggedOut) { waAlerted = true; alert('wa-logout', 'WhatsApp di server ke-logout. Scan QR yang aku kirim di sini (atau ketik **qr wa**) buat login lagi.'); return; }
  if (s.status === 'qr' || waTimer) return; // waiting for a scan is its own message
  if (!waDownSince) waDownSince = Date.now();
  waTimer = setTimeout(() => {
    waTimer = null;
    const now = require('../whatsapp').getState();
    if (now.status !== 'ready' && now.status !== 'qr') {
      waAlerted = true;
      alert('wa', `WhatsApp di server putus sejak ${clock(waDownSince)} (status: ${now.status}${now.error ? `, ${now.error}` : ''}). Aku coba nyambung lagi; kalau gak bisa, ketik **qr wa**.`);
    }
  }, 5 * 60000);
}

// ---------- disk and memory ----------
function resources() {
  try {
    const df = execFileSync('df', ['-Pk', o.dir], { encoding: 'utf8' }).trim().split('\n').pop().split(/\s+/);
    const freeGb = Number(df[3]) / 1048576;
    if (freeGb < 2) alert('disk', `Disk server tinggal ${freeGb.toFixed(1)} GB. Bersihin dikit ya (misalnya \`docker system prune\` atau folder /srv/hana-box/work).`);
  } catch {}
  const memMb = os.freemem() / 1048576;
  let availMb = memMb;
  try { availMb = Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))[1]) / 1024; } catch {}
  if (availMb < 150) alert('memory', `Memori server tinggal ${Math.round(availMb)} MB. Kalau terus begini, servernya bisa mati sendiri.`);
}

// ---------- backups ----------
const backupDir = () => path.join(o.dir, 'backups');
function prune(dir) {
  const files = fs.readdirSync(dir).filter((f) => /^hana-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const f of files.slice(0, Math.max(0, files.length - KEEP))) fs.unlinkSync(path.join(dir, f));
}
function sendToPc(file) {
  try {
    const data = fs.readFileSync(file);
    if (data.length > 12 * 1024 * 1024) { o.log('[backup] too big for the relay, kept on the server only'); return false; }
    return o.relay.send({ type: 'backup', name: path.basename(file), data: data.toString('base64') });
  } catch (e) { o.log('[backup] to PC', e.message); return false; }
}
let pendingPc = null;
function backup() {
  const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' }); // YYYY-MM-DD
  const file = path.join(backupDir(), `hana-${day}.db`);
  try {
    fs.mkdirSync(backupDir(), { recursive: true });
    if (fs.existsSync(file)) fs.unlinkSync(file);
    o.store.backup(file);
    prune(backupDir());
    o.log('[backup] saved', file, `${Math.round(fs.statSync(file).size / 1024)} KB`);
    pendingPc = sendToPc(file) ? null : file;
    if (!pendingPc) o.log('[backup] sent to the PC');
  } catch (e) {
    alert('backup', `Backup database Hana gagal: ${e.message}`);
  }
}
function lastBackupAge() {
  try {
    const f = fs.readdirSync(backupDir()).filter((x) => /^hana-.*\.db$/.test(x)).sort().pop();
    return f ? Date.now() - fs.statSync(path.join(backupDir(), f)).mtimeMs : Infinity;
  } catch { return Infinity; }
}
function scheduleBackups() {
  const next = () => {
    const now = new Date();
    const jkt = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
    const target = new Date(jkt); target.setHours(3, 0, 0, 0);
    if (target <= jkt) target.setDate(target.getDate() + 1);
    return target - jkt;
  };
  const loop = () => setTimeout(() => { backup(); loop(); }, next()).unref();
  loop();
  if (lastBackupAge() > 24 * 3600 * 1000) setTimeout(backup, 60000).unref();
}
// The PC came back: it gets the newest backup it missed.
function pcConnected() { if (pendingPc) { if (sendToPc(pendingPc)) { o.log('[backup] sent to the PC (late)'); pendingPc = null; } } }

function start(opts) {
  o = opts;
  const stopped = marks();
  setInterval(resources, 30 * 60000).unref();
  setTimeout(resources, 120000).unref();
  setInterval(flush, 15000).unref();
  scheduleBackups();
  return { stopped, waState, pcConnected, flush, backupNow: backup };
}

module.exports = { start, alert };
