// Static gate, no Electron needed: `node scripts/check.js`
//  1. every main-process file and renderer script parses (node --check; ES modules via a temp .mjs copy)
//  2. src/index.html's CSP sha256 still matches the importmap text (the CSP allows exactly that one inline script)
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-check-'));
let failed = 0;
const fail = (m) => { failed++; console.error('FAIL', m); };

const mainFiles = fs.readdirSync(root).filter((f) => f.endsWith('.js') && f !== 'electron-builder.personal.js');
const scriptFiles = fs.readdirSync(path.join(root, 'scripts')).filter((f) => f.endsWith('.js')).map((f) => 'scripts/' + f);
const classic = [...mainFiles, ...scriptFiles, 'src/settings.js', 'src/settings-tabs.js'];
const modules = ['src/pet.js', 'src/mixamo-vrm.js', 'src/wake.js'];

const syntax = (file, abs) => {
  const r = spawnSync(process.execPath, ['--check', abs], { encoding: 'utf8' });
  if (r.status !== 0) fail(`${file}\n${r.stderr}`); else console.log('ok  ', file);
};
for (const f of classic) syntax(f, path.join(root, f));
modules.forEach((f, i) => {
  const copy = path.join(tmp, `${i}-${path.basename(f, '.js')}.mjs`);
  fs.copyFileSync(path.join(root, f), copy);
  syntax(f, copy);
});
// Any other renderer script someone adds must be listed above.
const known = new Set([...classic, ...modules].map((f) => path.basename(f)));
for (const f of fs.readdirSync(path.join(root, 'src')).filter((f) => f.endsWith('.js') && !known.has(f))) fail(`src/${f} is not covered by scripts/check.js`);

// CSP hash vs importmap
const html = fs.readFileSync(path.join(root, 'src', 'index.html'), 'utf8');
const csp = html.match(/Content-Security-Policy"\s+content="([^"]*)"/);
const map = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
if (!csp || !map) fail('index.html: CSP meta or importmap not found');
else {
  const want = 'sha256-' + crypto.createHash('sha256').update(map[1].replace(/\r\n?/g, '\n'), 'utf8').digest('base64');
  if (csp[1].includes(`'${want}'`)) console.log('ok   CSP hash matches importmap');
  else fail(`index.html: importmap hash is '${want}' but the CSP lists ${(csp[1].match(/'sha256-[^']+'/g) || []).join(', ') || 'no hash'}. Update script-src.`);
}
fs.rmSync(tmp, { recursive: true, force: true });
if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log('all checks passed');
