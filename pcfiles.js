// "Kirimin CV-ku yang terbaru", from the phone: reads or sends one file from this PC, only from the folders the user
// picked in Settings (none by default). Checked here on the PC, on the real path, whatever the server or a model asks
// for: a link that leads out of a folder doesn't count, and keys, passwords and settings files never go out.
const fs = require('fs');
const os = require('os');
const path = require('path');

const MAX = 9.5 * 1024 * 1024; // what a Discord bot may send
const low = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
const inside = (p, dir) => low(p) === low(dir) || low(p).startsWith(low(dir).replace(/[\\/]+$/, '') + path.sep);
const real = (p) => { try { return fs.realpathSync.native(p); } catch { return null; } };
const SECRET = /^\.|\.(env|pem|key|pfx|p12|kdbx?|ppk|ovpn|rdp|jks|keystore|wallet|asc|gpg|sqlite|db)$|^id_(rsa|dsa|ed25519|ecdsa)|pass(word|wd|code|phrase)|kata[ _-]?sandi|credential|secret|seed[ _-]?phrase|private[ _-]?key|recovery[ _-]?(code|key)|api[ _-]?key|token|^cookies|login data/i;

let system = () => [process.env.SystemRoot, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramData, path.join(os.homedir(), 'AppData')];
// Why this folder can't be picked, or null.
function badFolder(dir, appDir = __dirname) {
  const r = real(dir);
  if (!r || !fs.statSync(r).isDirectory()) return 'that folder isn\'t there';
  if (path.parse(r).root === r) return 'a whole drive is too much, pick a folder in it';
  const home = real(os.homedir()) || os.homedir();
  if (inside(home, r)) return 'your whole user folder is too much, pick one inside it (Documents, for example)';
  for (const d of system().filter(Boolean)) if (inside(r, real(d) || d)) return 'that folder belongs to Windows or to apps';
  if (inside(r, real(appDir) || appDir) || inside(real(appDir) || appDir, r)) return 'Desk Pet\'s own folder has your keys in it';
  if (r.split(/[\\/]/).some((s) => /^\.[^.]/.test(s))) return 'hidden folders usually hold keys and settings';
  return null;
}
const folders = (cfg) => (Array.isArray(cfg?.files?.folders) ? cfg.files.folders : []).filter((d) => typeof d === 'string' && !badFolder(d));
// The real path if this file may be read, else { error }.
function allowed(p, cfg) {
  const dirs = folders(cfg);
  if (!dirs.length) return { error: 'the user hasn\'t picked any folder yet: on the PC, Settings → Connections → Discord → Files from your phone' };
  const r = real(path.resolve(String(p || '')));
  if (!r) return { error: 'that file isn\'t there (any more)' };
  const dir = dirs.find((d) => inside(r, real(d)));
  if (!dir) return { error: `that file isn't in a folder the user picked for this (${dirs.map((d) => path.basename(d)).join(', ')}); they can add its folder in Settings → Connections → Discord` };
  const st = fs.statSync(r);
  if (!st.isFile()) return { error: 'that is a folder, not a file' };
  if (path.relative(real(dir), r).split(/[\\/]/).some((s) => SECRET.test(s))) return { error: 'that looks like a file with passwords, keys or settings, and those never leave the PC' };
  if (st.size > MAX) return { error: `it is ${(st.size / 1048576).toFixed(0)} MB; Discord takes at most 9.5 MB from me` };
  return { path: r, size: st.size };
}

let getConfig = () => null; // the PC's config (brain.js)
const picked = () => folders(getConfig());
/** find(query) -> [{ path }] (pcctl.js findFiles). */
function tools(find) {
  return {
    pc_file: {
      description: 'A file on the user\'s PC, for when they are on their phone. send: send it to them in Discord ("kirimin CV-ku yang terbaru", "minta file laporan yang di laptop"). read: open it and get the text, to answer something about it ("di kontrak itu tanggal berapa selesainya?", "rangkumin proposal di laptop"). Use find_file first and pass the full path; if several could be meant, take the newest that clearly fits, or ask. Only folders the user picked in Settings work.',
      params: { action: { type: 'string', enum: ['send', 'read'] }, path: { type: 'string', description: 'Full path, from find_file' } },
      async run({ action, path: p }, ctx) {
        if (!p) return 'Failed: which file? Use find_file first.';
        let want = String(p);
        if (!path.isAbsolute(want)) { // only a name
          const hits = find({ query: path.parse(want).name, ext: path.extname(want).slice(1) }).filter((h) => !allowed(h.path, getConfig()).error);
          if (hits.length !== 1) return hits.length ? `Failed: more than one file fits: ${hits.slice(0, 5).map((h) => h.path).join('; ')}. Pass the full path of the right one.` : `Failed: ${allowed(want, getConfig()).error}`;
          want = hits[0].path;
        }
        const ok = allowed(want, getConfig());
        if (ok.error) return `Failed: ${ok.error}.`;
        if (!ctx?.sendPcFile) return 'Failed: files go through her server and Discord, which aren\'t connected right now.';
        await ctx.sendPcFile(fs.readFileSync(ok.path), path.basename(ok.path));
        return `${action === 'read' ? 'Read' : 'Sent'} ${path.basename(ok.path)}.`;
      },
    },
  };
}
module.exports = { configure: (fn) => { getConfig = fn; }, picked, inside, tools, badFolder, allowed, folders, SECRET, _system: (l) => { system = () => l; } };
