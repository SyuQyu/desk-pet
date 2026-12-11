// node scripts/test-habits.js — checks habits.js with a fake clock and fake windows, in a temp folder.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const habits = require('../habits');
const demo = require('./habits-demo');

const ok = (m) => console.log(`  ok  ${m}`);
const readAll = (dir) => fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('');

(async () => {
  // 1) Nothing is collected while learning is off.
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'habits-off-'));
    const learning = { enabled: false, ignoreWindowsMatching: demo.IGNORE };
    habits.start({ dir, getConfig: () => learning, idleSeconds: () => 0, foreground: async () => ({ ok: true, proc: 'Code', title: 'x' }) });
    habits.stop();
    const r = await habits.tick(new Date('2026-12-07T10:00:00'));
    assert.strictEqual(r.recorded, false);
    assert.strictEqual(fs.existsSync(dir) ? fs.readdirSync(dir).length : 0, 0);
    ok('off by default: nothing written');

    // 2) On: ignore list honored, titles never stored, idle not recorded.
    learning.enabled = true;
    let fg = { ok: true, proc: 'chrome', title: 'BCA KlikBCA Internet Banking - Google Chrome' };
    habits.start({ dir, getConfig: () => learning, idleSeconds: () => 0, foreground: async () => fg });
    habits.stop();
    assert.strictEqual((await habits.tick(new Date('2026-12-07T10:00:00'))).reason, 'ignored');
    fg = { ok: true, proc: 'msedge', title: 'New InPrivate tab - Microsoft Edge' };
    assert.strictEqual((await habits.tick(new Date('2026-12-07T10:00:30'))).reason, 'ignored');
    fg = { ok: true, proc: 'Bitwarden', title: 'Vault' };
    assert.strictEqual((await habits.tick(new Date('2026-12-07T10:01:00'))).reason, 'ignored');
    assert.strictEqual(readAll(dir), '');
    ok('ignore list: banking, InPrivate and password manager windows are not recorded');
    fg = { ok: true, proc: 'chrome', title: 'Lofi beats to study to - YouTube - Google Chrome' };
    const r2 = await habits.tick(new Date('2026-12-07T10:01:30'));
    assert.deepStrictEqual([r2.proc, r2.cat], ['chrome', 'media']);
    const stored = readAll(dir);
    assert.ok(!/lofi|youtube|google chrome/i.test(stored), `title leaked: ${stored}`);
    assert.deepStrictEqual(Object.keys(JSON.parse(stored.trim())), ['t', 'p', 'c']);
    ok(`stored only time/process/category: ${stored.trim()}`);
    habits.start({ dir, getConfig: () => learning, idleSeconds: () => 600, foreground: async () => fg });
    habits.stop();
    assert.strictEqual((await habits.tick(new Date('2026-12-07T10:02:00'))).reason, 'idle');
    ok('away (5+ min no input): not recorded');

    // 3) Retention and delete.
    fs.writeFileSync(path.join(dir, '2026-10-01.jsonl'), '{"t":"10:00:00","p":"code","c":"work"}\n');
    habits.prune(new Date('2026-12-07T10:00:00'));
    assert.ok(!fs.existsSync(path.join(dir, '2026-10-01.jsonl')));
    ok('files older than 30 days are deleted');
    assert.ok(habits.deleteAll() >= 1 && readAll(dir) === '');
    ok('Delete my data empties the folder');
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 4) Nudges on a fake clock.
  for (const kind of ['games', 'lateNight', 'stretch', 'morningApp']) {
    const r = await demo.run(kind);
    assert.ok(r.text, `${kind} nudge never fired`);
    ok(`${kind} nudge after ${r.fakeMinutes} fake min: "${r.text}"`);
  }
  const ren = await demo.run('games', { character: () => 'male' });
  ok(`Ren says it his way: "${ren.text}"`);

  // 5) Rate limit: a second games nudge does not follow right after the first.
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'habits-rate-'));
    const said = [];
    let now = new Date('2026-12-07T15:00:00');
    habits.start({ dir, getConfig: () => ({ enabled: true, ignoreWindowsMatching: [] }), idleSeconds: () => 0,
      foreground: async () => ({ ok: true, proc: 'RobloxPlayerBeta', title: '' }), say: (t) => said.push([now.toTimeString().slice(0, 5), t]) });
    habits.stop();
    for (let i = 0; i < 5 * 120; i++) { await habits.tick(now); now = new Date(now.getTime() + 30000); } // 5 h
    assert.ok(said.length >= 1 && said.length <= 2, `said ${said.length}`);
    if (said[1]) assert.ok(said[1][0] > '19:14', 'second nudge too soon');
    ok(`5 h of gaming → ${said.length} nudge(s) at ${said.map((s) => s[0]).join(', ')}`);

    // 6) Turning nudges off keeps learning but stays quiet.
    const quiet = [];
    now = new Date('2026-12-08T15:00:00');
    habits.start({ dir, getConfig: () => ({ enabled: true, nudges: false, ignoreWindowsMatching: [] }), idleSeconds: () => 0,
      foreground: async () => ({ ok: true, proc: 'RobloxPlayerBeta', title: '' }), say: (t) => quiet.push(t) });
    habits.stop();
    for (let i = 0; i < 4 * 120; i++) { await habits.tick(now); now = new Date(now.getTime() + 30000); }
    assert.strictEqual(quiet.length, 0);
    ok('nudges off: still records, says nothing');
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // 7) Profile and summary from a week of fake history.
  {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'habits-prof-'));
    demo.seedHistory(dir, new Date('2026-12-07T12:00:00'));
    habits.start({ dir, getConfig: () => ({ enabled: true }), idleSeconds: () => 0, foreground: async () => ({ ok: false }) });
    habits.stop();
    const p = habits.buildProfile(new Date('2026-12-07T12:00:00'));
    assert.strictEqual(p.morningApp, 'code');
    assert.ok(p.longSessions.count >= 6);
    const s = habits.summary(new Date('2026-12-07T12:00:00'));
    assert.ok(/08:30/.test(s) && /00:29|00:30/.test(s), s);
    ok(`summary: ${s}`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('all habits tests passed');
})().catch((e) => { console.error(e); process.exit(1); });
