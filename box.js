// Hana's sandbox computer (server/box/): a script runs in a throwaway Docker container through the
// root-owned /usr/local/bin/hana-box helper, the only thing the deskpet user may run with sudo. The box
// has internet but no way to this server, her data, the user's accounts or any key. /work stays between
// runs (/srv/hana-box/work on the server), so she can keep files and send them to the user.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const HELPER = '/usr/local/bin/hana-box';
const WORK = '/srv/hana-box/work';
const INBOX = '/srv/hana-box/inbox'; // what the user sent; scripts see it read-only as /work/inbox
const LIMIT = 20000; // bytes of output kept from each stream
const available = () => process.platform === 'linux' && fs.existsSync(HELPER);

function run(language, code, { seconds = 60, limit = LIMIT } = {}) {
  return new Promise((resolve) => {
    const p = spawn('sudo', ['-n', HELPER, language, String(seconds)], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const keep = (s, d) => (s.length > limit ? s : (s + d).slice(0, limit + 1));
    p.stdout.on('data', (d) => { out = keep(out, d.toString()); });
    p.stderr.on('data', (d) => { err = keep(err, d.toString()); });
    p.on('error', (e) => resolve({ code: -1, stdout: '', stderr: e.message }));
    p.on('close', (code) => resolve({ code, stdout: out, stderr: err, timedOut: code === 124 || code === 137 || /stopped after/.test(err) }));
    p.stdin.end(String(code));
  });
}

// A file in /work, for sending to the user. null if it isn't there (or tries to leave /work).
function file(rel) {
  // realpath: a script could leave a link in /work that points at a file of this server.
  let full, root;
  try { root = fs.realpathSync(WORK); full = fs.realpathSync(path.resolve(WORK, String(rel || '').replace(/^\/?work\//, ''))); } catch { return null; }
  if (!full.startsWith(root + path.sep) || !fs.statSync(full).isFile()) return null;
  return { full, name: path.basename(full), size: fs.statSync(full).size };
}

// Puts a file of the user where her scripts can read it. Returns its path in the box, or null when there is no box.
// The folder is outside /work, so nothing a script leaves behind can lead this write somewhere else.
const KEEP_DAYS = 14;
function put(name, buffer, dir = INBOX) {
  if (!fs.existsSync(dir)) return null;
  for (const d of fs.readdirSync(dir)) {
    const p = path.join(dir, d);
    try { if (Date.now() - fs.statSync(p).mtimeMs > KEEP_DAYS * 86400000) fs.rmSync(p, { recursive: true, force: true }); } catch {}
  }
  const id = Math.random().toString(36).slice(2, 8);
  const safe = path.basename(String(name || 'file').replace(/\\/g, '/')).replace(/[^\p{L}\p{N} ._()-]/gu, '_').replace(/^\.+/, '').slice(-80) || 'file';
  fs.mkdirSync(path.join(dir, id), { mode: 0o755 });
  fs.writeFileSync(path.join(dir, id, safe), buffer, { mode: 0o644 });
  return `/work/inbox/${id}/${safe}`;
}

module.exports = { available, run, file, put, WORK, INBOX };
