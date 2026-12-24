// `npm test`: static checks and every test file under plain node (Electron is stubbed, see stub-electron.js).
// The groups don't share anything, so they run side by side; each one's output is printed whole when it ends.
const { spawn } = require('child_process');
const path = require('path');
const stub = path.join(__dirname, 'stub-electron.js');
const steps = [
  ['check.js'],
  ['--require', stub, 'test-habits.js'],
  ['--require', stub, 'test-focus.js'],
  ['--require', stub, 'test-secretguard.js'],
  ['--require', stub, '--test', '--test-concurrency=4', 'test-quick.js', 'test-people.js', 'test-wardrobe.js', 'test-bond.js', 'test-friend.js', 'test-wake.js', 'test-clipboard.js', 'test-spotify.js', 'test-discord.js', 'test-brain.js', 'test-sync.js', 'test-wawatch.js', 'test-wa-watch-flow.js', 'test-store.js', 'test-commands.js', 'test-agent.js', 'test-wapersona.js', 'test-ack.js', 'test-calendar.js', 'test-edges.js', 'test-jobs.js', 'test-wa-stall.js', 'test-gwrite.js', 'test-assist.js', 'test-hear.js', 'test-keep.js', 'test-presence.js', 'test-tone.js', 'test-waflow.js', 'test-held.js', 'test-triggers.js', 'test-selfcheck.js'],
];
const run = (s) => new Promise((resolve) => {
  const args = s.map((a) => (/^(test-.*|check)\.js$/.test(a) ? path.join(__dirname, a) : a));
  const p = spawn(process.execPath, args, { cwd: path.join(__dirname, '..') });
  let out = '';
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('error', (e) => { out += e.message; });
  p.on('close', (code) => { console.log(`\n$ node ${s.map((a) => path.basename(a)).join(' ')}\n${out}`); resolve(code === 0 ? null : s); });
});
Promise.all(steps.map(run)).then((bad) => {
  bad = bad.filter(Boolean);
  for (const s of bad) console.error(`FAILED: node ${s.map((a) => path.basename(a)).join(' ')}`);
  if (bad.length) process.exit(1);
  console.log('all tests passed');
});
