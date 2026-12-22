// Hana's sandbox computer (server/box/): a script runs in a throwaway Docker container through the
// root-owned /usr/local/bin/hana-box helper, the only thing the deskpet user may run with sudo. The box
// has internet but no way to this server, her data, the user's accounts or any key. /work stays between
// runs (/srv/hana-box/work on the server), so she can keep files and send them to the user.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const HELPER = '/usr/local/bin/hana-box';
const WORK = '/srv/hana-box/work';
const LIMIT = 20000; // bytes of output kept from each stream
const available = () => process.platform === 'linux' && fs.existsSync(HELPER);

function run(language, code, { seconds = 60 } = {}) {
  return new Promise((resolve) => {
    const p = spawn('sudo', ['-n', HELPER, language, String(seconds)], { stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '', err = '';
    const keep = (s, d) => (s.length > LIMIT ? s : (s + d).slice(0, LIMIT + 1));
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

module.exports = { available, run, file, WORK };
