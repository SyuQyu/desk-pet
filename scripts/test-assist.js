// money.js, promises.js, reports.js, work.js: the assistant's everyday jobs.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const money = require('../money'), promises = require('../promises'), reports = require('../reports'), work = require('../work'), agent = require('../agent');
const usage = require('../usage'), brain = require('../brain'), actions = require('../actions');
const at = (s) => Date.parse(`${s}:00+07:00`);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-as-'));
const quietHost = { log() {}, voice: () => '', config: () => ({}), signals: async () => [], think: async () => '{}', say() {}, act() {} };
function freshAgent() { agent._reset(); agent.init(tmp()); agent.start(quietHost); }

test('amounts and quick notes', () => {
  for (const [t, n] of [['35rb', 35000], ['35 ribu', 35000], ['Rp 35.000', 35000], ['Rp35.000,00', 35000], ['1,2jt', 1200000], ['1.250.000', 1250000], ['50k', 50000], ['12,500', 12500], [35000, 35000]]) assert.equal(money.amountOf(t), n, String(t));
  for (const t of ['', 'abc', '0', '-5']) assert.equal(money.amountOf(t), null, t);
  assert.deepEqual(money.quick('makan 35rb').args, { action: 'add', amount: '35rb', what: 'makan' });
  assert.equal(money.quick('tadi bayar kos 1,5jt').args.what, 'kos');
  for (const t of ['harga makan 35rb?', 'mau beli laptop 5jt', 'gaji 10jt', 'ingetin makan 30k', 'volume 50', 'followers 50k', 'fokus 25 menit', 'budget makan 50rb']) assert.equal(money.quick(t), null, t);
  assert.equal(actions.quickCommand('makan 35rb').name, 'expense');
});
test('spending: add, recap by category, undo id; hers and the user\'s don\'t mix', async () => {
  money.init(tmp(), true);
  const x = money.tools.expense.run;
  assert.match(await x({ action: 'add', amount: '35rb', what: 'makan siang' }), /Rp35\.000 \(makan\)/);
  await x({ action: 'add', amount: '50rb', what: 'bensin' });
  assert.match(await x({ action: 'recap' }), /Rp85\.000 dari 2[\s\S]*transport: Rp50\.000 \(59%\)/);
  assert.match(await x({ action: 'remove', what: 'bensin' }), /^Removed/);
  assert.match(await x({ action: 'remove', what: '' }), /^Failed/);
  assert.equal(money.before('2027-01'), '2026-12');
  assert.ok(usage.isCostQuestion('kamu habis berapa hari ini?')); assert.ok(!usage.isCostQuestion('pengeluaran bulan ini berapa?'));
});
test('a receipt line is taken out of the answer', () => {
  const r = brain.takeReceipt('[happy] Struk kopi ya.\nRECEIPT {"total":"35.000","what":"Kopi Kenangan","category":"makan","date":""}');
  assert.equal(r.text, '[happy] Struk kopi ya.'); assert.equal(r.receipt.amount, '35.000');
  assert.equal(brain.takeReceipt('[happy] Kucing lucu.').receipt, null);
  assert.equal(brain.takeReceipt('[happy] Hm. RECEIPT {rusak').receipt, null);
});

test('promises: only real ones, once, and not nagged when done already', async () => {
  for (const t of ['besok aku kirim ya filenya', 'ntar gw transfer', "I'll send it tomorrow"]) assert.ok(promises.sounds(t), t);
  for (const t of ['besok kamu kirim ga?', 'wkwk iya', 'oke siap', 'aku kirim tadi']) assert.ok(!promises.sounds(t), t);
  freshAgent(); promises._reset();
  const dms = []; let say = '{"promise":true,"what":"Kirim file laporan","due":"2026-12-23 10:00"}';
  promises.start({ log() {}, recent: async () => [{ fromMe: true, text: 'ok', at: Date.now() + 1000 }], think: async () => say, dm: async (t) => dms.push(t) });
  const now = at('2026-12-22T20:00');
  await promises.note('c1', { name: 'Budi', texts: ['besok aku kirim ya'] }, now);
  assert.equal(agent.openTasks().length, 1); assert.match(agent.openTasks()[0].text, /Kirim file laporan \(janji ke Budi di WA\)/);
  say = '{"done":false}';
  assert.equal(await promises.tick(at('2026-12-23T09:00')), 0);
  assert.equal(await promises.tick(at('2026-12-23T10:01')), 1); assert.match(dms[0], /janji ke \*\*Budi\*\*.*Kirim file laporan/);
  assert.equal(await promises.tick(at('2026-12-23T10:02')), 0);
  assert.equal(await promises.tick(at('2026-12-24T06:00')), 0); // not at night
  say = '{"done":true}';
  assert.equal(await promises.tick(at('2026-12-24T10:05')), 0); assert.equal(agent.openTasks().length, 0);
  say = '{"promise":false}'; assert.equal(await promises.note('c1', { name: 'B', texts: ['x'] }, now), null);
});

const NOW = at('2026-12-23T07:00');
const ev = (title, from, to, o = {}) => ({ id: title, title, start: new Date(at(`2026-12-23T${from}`)), end: new Date(at(`2026-12-23T${to}`)), allDay: false, people: [], about: '', location: '', meet: '', ...o });
function repo(over = {}) {
  reports._reset(); reports.init(tmp()); freshAgent(); money.init(tmp(), true);
  const dms = [], asked = [], list = [ev('Weekly AIT', '08:30', '09:00'), ev('Review PD', '14:00', '15:00')];
  reports.start({ log() {}, events: async (a, b) => list.filter((e) => e.start < b && e.end > a), waiting: async () => [{ name: 'Budi', text: 'jadi gak?' }], work: async () => [], mailAbout: async () => [], chatWith: async () => null,
    think: async (m) => { asked.push(m); return '- bahas X'; }, dm: async (t) => { dms.push(t); }, config: () => ({}), ...over });
  return { dms, asked, list };
}
test('reports: once a day at their time, from facts only', async () => {
  const r = repo();
  agent.addTask('bayar kos', { due: at('2026-12-23T12:00') });
  await reports.tick(NOW - 60000); assert.equal(r.dms.length, 0);
  await reports.tick(NOW); await reports.tick(NOW + 60000);
  assert.equal(r.dms.length, 1); for (const s of ['08:30–09:00 Weekly AIT', 'bayar kos', 'Budi: "jadi gak?"']) assert.ok(r.dms[0].includes(s), s);
  await reports.tick(at('2026-12-23T18:00'));
  assert.equal(r.dms.length, 2); assert.match(r.dms[1], /Kelar hari ini[\s\S]*Weekly AIT[\s\S]*Belum kelar[\s\S]*bayar kos \(telat/);
  assert.equal(r.asked.length, 0);
  assert.match(await reports.tools.daily_report.run({ action: 'set', which: 'evening', value: 'off' }), /evening report off/);
  assert.match(await reports.tools.daily_report.run({ action: 'set', which: 'morning', value: '6.30' }), /at 6:30/);
  assert.match(await reports.tools.daily_report.run({ action: 'set', which: 'morning', value: 'pagi' }), /^Failed/);
});
test('reports: a calendar that can\'t be read is said, and an unsent report is tried again', async () => {
  let ok = false; const got = [];
  repo({ events: async () => { throw new Error('x'); }, dm: async (t) => { if (!ok) return false; got.push(t); } });
  await reports.tick(NOW); ok = true; await reports.tick(NOW + 60000);
  assert.equal(got.length, 1); assert.match(got[0], /gak bisa aku baca/);
});
test('meeting preparation: only with something to say, once per meeting', async () => {
  const r = repo();
  r.list.splice(0, 2, ev('Review PD', '14:00', '15:00', { about: 'Bahas dashboard', people: [{ name: 'Budi', email: 'b@x.id' }] }), ev('Futsal', '14:00', '15:00'));
  await reports.tick(at('2026-12-23T13:30')); assert.equal(r.dms.length, 0);
  await reports.tick(at('2026-12-23T13:40')); await reports.tick(at('2026-12-23T13:45'));
  assert.equal(r.dms.length, 1); assert.match(r.dms[0], /14:00 Review PD[\s\S]*Bareng: Budi[\s\S]*bahas X/);
  assert.deepEqual(reports.topicWords('Biweekly Testing Dashboard (ND, PD)'), ['Testing', 'Dashboard']);
});
test('work: read only, not connected says so, one broken service doesn\'t hide the other', async () => {
  work._reset(); delete process.env.GITHUB_TOKEN; delete process.env.SLACK_TOKEN;
  assert.deepEqual(await work.signals(), []); assert.match(await work.tools.work_watch.run(), /^Failed: Not connected/);
  process.env.GITHUB_TOKEN = 't'; process.env.SLACK_TOKEN = 's';
  const real = globalThis.fetch, methods = [];
  globalThis.fetch = async (u, o) => { methods.push(o.method || 'GET'); const s = decodeURIComponent(String(u));
    const j = /review-requested/.test(s) ? { items: [{ id: 1, number: 7, title: 'Fix login', user: { login: 'ani' }, repository_url: 'https://api.github.com/repos/a/b', html_url: 'https://github.com/a/b/pull/7' }] }
      : /user\/repos/.test(s) ? [{ full_name: 'a/b', default_branch: 'main' }] : /actions\/runs/.test(s) ? { workflow_runs: [{ id: 9, conclusion: 'failure', updated_at: new Date().toISOString(), name: 'CI', head_branch: 'main' }] }
        : /slack/.test(s) ? { ok: false, error: 'invalid_auth' } : { items: [] };
    return { ok: true, status: 200, json: async () => j }; };
  const out = await work.tools.work_watch.run(); globalThis.fetch = real; delete process.env.GITHUB_TOKEN; delete process.env.SLACK_TOKEN;
  assert.match(out, /a\/b#7 "Fix login"[\s\S]*Build failed on a\/b[\s\S]*Slack: invalid_auth/); assert.ok(methods.every((m) => m === 'GET'));
});
