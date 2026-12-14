// `npm test`: static checks, then every test file under plain node (Electron is stubbed, see stub-electron.js).
const { spawnSync } = require('child_process');
const path = require('path');
const stub = path.join(__dirname, 'stub-electron.js');
const steps = [
  ['check.js'],
  ['--require', stub, 'test-habits.js'],
  ['--require', stub, 'test-focus.js'],
  ['--require', stub, 'test-secretguard.js'],
  ['--require', stub, '--test', 'test-quick.js', 'test-wake.js', 'test-clipboard.js', 'test-spotify.js', 'test-discord.js', 'test-brain.js', 'test-sync.js', 'test-wawatch.js', 'test-wa-watch-flow.js', 'test-store.js', 'test-commands.js'],
];
for (const s of steps) {
  const args = s.map((a, i) => (/^test-.*\.js$|^check\.js$/.test(a) ? path.join(__dirname, a) : a));
  console.log(`\n$ node ${s.join(' ')}`);
  const r = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: path.join(__dirname, '..') });
  if (r.status !== 0) { console.error(`\nFAILED: node ${s.join(' ')}`); process.exit(r.status || 1); }
}
console.log('\nall tests passed');
