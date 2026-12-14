// commands.js (action log, undo, standing permissions, routines, schedules) and pcctl.js file helpers.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const fresh = () => {
  for (const m of ['../commands', '../store']) delete require.cache[require.resolve(m)];
  const c = require('../commands');
  c.init(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-cmd-')));
  return c;
};
// A tiny tool set: a fake execute that runs these and records like actions.execute does.
function rig(c) {
  const ran = [];
  const base = {
    open_app: { confirm: null, run: async ({ name }) => `Opened ${name}.` },
    close_app: { confirm: () => 'Close?', run: async ({ name }) => `Closed ${name}.` },
    whatsapp_send: { confirm: () => 'Send?', run: async () => 'Sent.' },
    set_volume: { run: async ({ percent }) => `Volume set to ${percent}% (was 40%).` },
  };
  const all = { ...base };
  let asked = 0;
  const execute = async (name, args, ctx) => {
    const t = all[name];
    const q = t.confirm?.(args);
    if (q && !c.trusted(name)) { asked++; if (!(await ctx.confirm(q))) return 'The user said no, so nothing was done.'; }
    const out = await t.run(args || {}, ctx);
    ran.push([name, args]); c.record(name, args, out, 'pc');
    return out;
  };
  Object.assign(all, c.tools(execute, all));
  return { all, execute, ran, asked: () => asked };
}
const ctx = { confirm: async () => true };

test('undo: closes the app it opened, sets the volume back, and says when nothing can be undone', async () => {
  const c = fresh(); const r = rig(c);
  assert.match(await r.all.undo_last.run({}, ctx), /nothing recent/);
  await r.execute('open_app', { name: 'notepad' }, ctx);
  assert.match(await r.all.undo_last.run({}, ctx), /Undid open_app.*Closed notepad/);
  await r.execute('set_volume', { percent: 10 }, ctx);
  assert.match(await r.all.undo_last.run({}, ctx), /Volume set to 40%/);
  await r.execute('whatsapp_send', {}, ctx);
  assert.match(await r.all.undo_last.run({}, ctx), /can't be undone/);
});

test('action log lists today\'s actions with where they came from', async () => {
  const c = fresh(); const r = rig(c);
  await r.execute('open_app', { name: 'chrome' }, ctx);
  const out = await r.all.action_log.run({});
  assert.match(out, /\[pc\] open_app \{"name":"chrome"\} -> Opened chrome/);
});

test('trust: skips the Yes only for allowed tools, never for sending', async () => {
  const c = fresh(); const r = rig(c);
  assert.match(await r.all.trust_action.run({ tool: 'whatsapp_send', on: true }), /always asked/);
  assert.match(await r.all.trust_action.run({ tool: 'close_app', on: true }), /won't ask/);
  await r.execute('close_app', { name: 'x' }, ctx);
  assert.strictEqual(r.asked(), 0);
  await r.all.trust_action.run({ tool: 'close_app', on: false });
  await r.execute('close_app', { name: 'x' }, ctx);
  assert.strictEqual(r.asked(), 1);
});

test('routines: saved, run by name in order, refused with unknown steps', async () => {
  const c = fresh(); const r = rig(c);
  assert.match(await r.all.routine.run({ action: 'save', name: 'x', steps: [{ tool: 'nope' }] }), /no action called nope/);
  assert.match(await r.all.routine.run({ action: 'save', name: 'Mode Kerja', steps: [{ tool: 'open_app', args: { name: 'vscode' } }, { tool: 'set_volume', args: { percent: 20 } }] }), /Saved the routine "mode kerja"/);
  assert.strictEqual(c.routineFor('mode kerja'), 'mode kerja');
  assert.strictEqual(c.routineFor('jalanin rutinitas mode kerja dong'), 'mode kerja');
  assert.strictEqual(c.routineFor('mode kerja itu apa'), null);
  const out = await r.all.routine.run({ action: 'run', name: 'mode kerja' }, ctx);
  assert.deepStrictEqual(r.ran.map((x) => x[0]), ['open_app', 'set_volume']);
  assert.match(out, /Opened vscode[\s\S]*Volume set to 20%/);
});

test('schedules: days parsed, due tasks run once, "once" removed after', async () => {
  const c = fresh(); const r = rig(c);
  assert.strictEqual(c.parseDays('senin, jumat'), 'mon,fri');
  assert.strictEqual(c.parseDays('tiap hari'), 'daily');
  assert.strictEqual(c.parseDays('blah'), null);
  assert.match(await r.all.schedule_task.run({ action: 'add', time: '08:00', days: 'daily', task: 'x' }), /server/);
  const fired = [];
  const s = c.startScheduler(async (t) => fired.push(t.task));
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
  const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  assert.match(await r.all.schedule_task.run({ action: 'add', time: hm, days: 'once', task: 'rangkum email' }), /Scheduled \[id \w+\]/);
  assert.match(await r.all.schedule_task.run({ action: 'add', time: '03:07', days: 'daily', task: 'later' }), /Scheduled/);
  await s.tick(); await s.tick();
  assert.deepStrictEqual(fired, ['rangkum email']);
  assert.doesNotMatch(await r.all.schedule_task.run({ action: 'list' }), /rangkum email/);
  assert.match(await r.all.schedule_task.run({ action: 'list' }), /03:07 daily: later/);
});

test('pcctl: files only inside home; programs never opened; search by name and type', () => {
  const p = require('../pcctl');
  assert.ok(p.insideHome(path.join(os.homedir(), 'Documents', 'a.pdf')));
  assert.ok(!p.insideHome('C:\\Windows\\system32\\cmd.exe'));
  assert.ok(!p.insideHome(path.join(os.homedir(), '..', 'other', 'x.txt')));
  for (const f of ['a.exe', 'b.BAT', 'c.ps1', 'd.lnk', 'e.vbs']) assert.ok(p.NEVER_OPEN.test(f), f);
  for (const f of ['a.pdf', 'b.docx', 'c.png']) assert.ok(!p.NEVER_OPEN.test(f), f);
  assert.ok(Array.isArray(p.findFiles({ query: 'zzqqxx-not-a-file' })));
});

test('undo steps back one action at a time and never undoes its own undo', async () => {
  const c = fresh(); const r = rig(c);
  await r.execute('open_app', { name: 'a' }, ctx);
  await r.execute('open_app', { name: 'b' }, ctx);
  assert.match(await r.all.undo_last.run({}, ctx), /Closed b/);
  assert.match(await r.all.undo_last.run({}, ctx), /Closed a/);
  assert.match(await r.all.undo_last.run({}, ctx), /nothing recent/);
});

test('undo skips actions that failed (nothing happened there)', async () => {
  const c = fresh(); const r = rig(c);
  await r.execute('open_app', { name: 'a' }, ctx);
  c.record('schedule_task', { action: 'add' }, 'Failed: the server isn\'t reachable', 'pc');
  assert.match(await r.all.undo_last.run({}, ctx), /Closed a/);
});
