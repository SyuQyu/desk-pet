// intent.js, jobs.js, and the server-computer wordings in actions.js.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const intent = require('../intent'), jobs = require('../jobs'), actions = require('../actions');

test('intent: reads the model\'s JSON, survives rubbish and slowness, skips small talk', async () => {
  assert.deepEqual(intent.parse('```json\n{"act":true,"area":"computer"}```'), { act: true, area: 'computer', hard: false });
  assert.deepEqual(intent.parse('{"act":true,"area":"chat"}'), { act: false, area: 'chat', hard: false });
  assert.equal(intent.parse('sure!'), null);
  assert.equal(await intent.read('x', [], () => new Promise(() => {}), 20), null);
  assert.equal(await intent.read('x', [], async () => { throw new Error('down'); }), null);
  for (const t of ['wkwkwk', 'makasih ya', 'oke', 'iya']) assert.ok(!intent.worthAsking(t), t);
  for (const t of ['itu yang tadi coba lagi', 'coba akses browser di vm kamu']) assert.ok(intent.worthAsking(t), t);
});
test('server wordings are not taken for apps on the PC', () => {
  for (const t of ['buka browser di server', 'jalankan script python itu', 'buka chrome di vm kamu', 'jalanin di komputer kamu', 'coba buka browsermu sendiri']) assert.equal(actions.quickCommand(t), null, t);
  assert.equal(actions.quickCommand('buka chrome').name, 'open_app');
});
test('one Yes covers the fixes of a script, but not after private things were read', () => {
  const ask = (ctx) => actions.TOOLS.run_code.confirm({ language: 'python', code: 'print(1)' }, ctx);
  assert.ok(ask({}));
  assert.equal(ask({ codeOk: true }), null);
  assert.ok(ask({ codeOk: true, sawPrivate: true }));
});

const call = (name, args, id = 'c') => ({ content: '', tool_calls: [{ id, function: { name, arguments: JSON.stringify(args) } }] });
const made = (head) => { const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-file-')), 'hasil.docx'); fs.writeFileSync(f, head); return f; };
const DOCX = made('PK\x03\x04 a zip');
function setup(steps, over = {}) {
  jobs._reset();
  jobs.init(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-jobs-')));
  const seen = { ran: [], sent: [], model: [] };
  let n = 0;
  const host = {
    retryMs: 1, allowed: () => true,
    model: async (m) => { seen.model.push(m); const s = steps[Math.min(n++, steps.length - 1)]; if (s instanceof Error) throw s; return s; },
    box: { available: () => true, file: (p) => (/hasil\.docx$/.test(p) ? { name: 'hasil.docx', size: 10, full: DOCX } : null), run: async (l, c) => { seen.ran.push([l, c]); return { code: 0, stdout: 'ok', stderr: '' }; } },
    browse: { search: async () => [{ title: 'T', url: 'https://x', snippet: 's' }], read: async (u) => ({ title: 'P', url: u, text: 'isi' }) },
    deliver: async (j, f) => { seen.sent.push([j.status, j.summary, f.map((x) => x.name)]); }, ...over,
  };
  return { host, seen };
}
const finished = async () => { for (let i = 0; i < 200 && jobs._state().some((j) => ['queued', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 5)); await new Promise((r) => setTimeout(r, 10)); };

test('a job runs scripts in its own folder, may not claim files it didn\'t make, and delivers once', async () => {
  const { host, seen } = setup([call('search', { query: 'kopi' }), new Error('HTTP 502'), call('run', { language: 'python', code: 'print(1)', why: 'tes' }),
    call('finish', { ok: true, summary: 'beres', files: ['gak-ada.pdf'] }), call('finish', { ok: true, summary: 'beres', files: ['hasil.docx'] })]);
  await jobs.start(host);
  assert.match(await jobs.tools.long_task.run({ action: 'start', task: 'riset kopi terus bikin dokumen', title: 'Riset kopi' }), /Started "Riset kopi"/);
  await finished();
  assert.deepEqual(seen.sent, [['done', 'beres', ['hasil.docx']]]);
  assert.match(seen.ran[0][1], /chdir\("\/work\/riset-kopi-\w+"\)/);
  assert.match(JSON.stringify(seen.model.at(-1)), /not in the job folder/);
  assert.equal(jobs._state()[0].messages, undefined);
  assert.match(await jobs.tools.long_task.run({ action: 'again', task: 'pakai bahasa inggris' }), /Going on/);
  assert.match(jobs._state()[1].task, /riset kopi[\s\S]*pakai bahasa inggris/);
  await finished();
});
test('text in a .docx is not a Word file: not written, not sent', async () => {
  const fake = made('# just text');
  const { host, seen } = setup([call('write_file', { path: 'hasil.docx', content: '# x' }), call('finish', { summary: 'ini', files: ['hasil.docx'] }), call('finish', { summary: 'gagal', files: [], ok: false })],
    { box: { available: () => true, file: () => ({ name: 'hasil.docx', size: 11, full: fake }), run: async () => ({ code: 0, stdout: 'ok', stderr: '' }) } });
  jobs.start(host); jobs.add('buat dokumen'); await finished();
  const said = seen.model.at(-1).filter((m) => m.role === 'tool').map((m) => m.content);
  assert.match(said[0], /can't be opened/); assert.match(said[1], /not a real file/);
  assert.deepEqual(seen.sent.map((x) => x[2]), [[]]);
});
test('search: DuckDuckGo results are read, ads and results about something else are dropped', () => {
  const { parseDuck, fits } = require('../browse');
  const one = (href, t) => `<div class="result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="${href}">${t}</a></h2><a class="result__snippet" href="x">Free <b>plan</b> &amp; limits</a></div>`;
  const r = parseDuck(one('//duckduckgo.com/y.js?ad=1', 'Ad') + one('//duckduckgo.com/l/?uddg=https%3A%2F%2Fnotion.com%2Fpricing&amp;rut=1', 'Notion &#x27;Pricing&#x27;'));
  assert.deepEqual(r, [{ title: "Notion 'Pricing'", url: 'https://notion.com/pricing', snippet: 'Free plan & limits' }]);
  assert.ok(fits('Notion pricing free plan 2026', r[0]));
  assert.ok(!fits('Notion pricing free plan 2026', { title: 'Samsung Smart TV', snippet: 'usb ports', url: 'https://samsung.com' }));
});
test('a job stops at the budget, on "batalin", and never goes on for ever', async () => {
  const a = setup([call('search', { query: 'x' })], { allowed: () => false });
  await jobs.start(a.host); jobs.add('x', 'x'); await finished();
  assert.match(a.seen.sent[0][1], /budget/);
  const b = setup([call('search', { query: 'x' })]);
  await jobs.start(b.host); jobs.add('x', 'x'); await finished();
  assert.equal(b.seen.sent[0][0], 'failed'); assert.match(b.seen.sent[0][1], /45 langkah/);
  const c = setup([call('search', { query: 'x' })]);
  c.host.browse.search = async () => { await jobs.tools.long_task.run({ action: 'stop' }); return []; };
  await jobs.start(c.host); jobs.add('x', 'x'); await finished();
  assert.equal(jobs._state()[0].status, 'stopped'); assert.equal(c.seen.sent.length, 0);
});
test('no server: the tool says so and asks nothing; paths can\'t leave the folder', async () => {
  jobs._reset();
  assert.equal(jobs.tools.long_task.confirm({ action: 'start', task: 'x' }), null);
  assert.match(await jobs.tools.long_task.run({ action: 'start', task: 'x' }), /^Failed/);
  assert.equal(jobs.okPath('../x'), null); assert.equal(jobs.okPath('a/../../x'), null); assert.equal(jobs.okPath('a/b.md'), 'a/b.md');
});
