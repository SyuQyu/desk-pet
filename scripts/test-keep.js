// Lasting rules (rules.js), searching everywhere (lookup.js), watching pages (watches.js), and long jobs that ask
// and check themselves (jobs.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const rules = require('../rules'), lookup = require('../lookup'), watches = require('../watches'), jobs = require('../jobs');
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `dp-${n}-`));

test('rules: corrections are recognised, ordinary chat is not', () => {
  for (const t of ['jangan gitu lagi dong', 'mulai sekarang jawabnya pendek aja', 'lain kali tanya dulu ya', 'kan udah aku bilang pake bahasa indo', "don't call me boss again", 'from now on use bullet points', 'aku gak suka kamu pake emoji', 'aturanku apa aja', 'kamu kok jawabnya panjang banget, singkat aja kalo ngomong', 'your answers are too long']) assert.ok(rules.sounds(t), t);
  for (const t of ['wkwk lucu banget', 'cuaca besok gimana', 'puterin lagu lagi', 'makasih ya', 'lagi ngapain?', 'jawab dong', 'videonya panjang banget', 'bales chat budi bilang oke']) assert.ok(!rules.sounds(t), t);
});
test('rules: saved once, said again replaces, shown to the right places, removed by number or words', async () => {
  rules._reset(); rules.init(tmp('rules'));
  const run = rules.tools.my_rules.run;
  assert.match(await run({ action: 'add', rule: 'Jawab maksimal dua kalimat' }), /Saved/);
  await run({ action: 'add', rule: 'Jawab maksimal dua kalimat aja' });
  await run({ action: 'add', rule: 'Jangan pakai emoji di WhatsApp', where: 'whatsapp' });
  await run({ action: 'add', rule: 'Dokumen selalu ada daftar isi', where: 'jobs' });
  assert.equal(rules.list().length, 3);
  assert.match(rules.promptBlock(), /dua kalimat aja/); assert.doesNotMatch(rules.promptBlock(), /emoji|daftar isi/);
  assert.match(rules.promptBlock('whatsapp'), /emoji/); assert.doesNotMatch(rules.promptBlock('whatsapp'), /dua kalimat/);
  assert.match(rules.promptBlock('jobs'), /dua kalimat[\s\S]*daftar isi/);
  assert.match(await run({ action: 'remove', rule: 'soal emoji' }), /removed: "Jangan pakai emoji/);
  assert.match(await run({ action: 'remove', rule: '1' }), /removed: "Jawab/);
  assert.match(await run({ action: 'remove', rule: 'kucing' }), /^Failed/);
});
test('rules: the newer list wins between PC and server', () => {
  rules._reset(); rules.init(tmp('rules'));
  let sent = null; rules.setOnChange((s) => { sent = s; });
  rules.add('Panggil aku Pandu');
  assert.equal(sent.rules.length, 1);
  assert.equal(rules.merge({ updated: 5, rules: [] }), false);
  sent = null;
  assert.equal(rules.merge({ updated: Date.now() + 1000, rules: [] }), true);
  assert.equal(rules.list().length, 0); assert.equal(sent, null); // nothing echoes back
});

test('search everywhere: every place is asked, and one that fails is named', async () => {
  const asked = [];
  const from = {
    whatsapp: async (q) => { asked.push(q); return { rows: ['Mon 21 Dec Andi: invoice udah gw kirim'] }; }, mail: async () => { throw new Error('not connected'); },
    calendar: async () => ({ rows: [] }), notes: async () => ({ rows: [], note: 'x' }),
  };
  const out = await lookup.everywhere({ keywords: 'invoice, tagihan', person: 'Andi', days: 14 }, from);
  assert.deepEqual(asked[0].words, ['invoice', 'tagihan']); assert.equal(asked[0].person, 'Andi');
  assert.match(out, /WhatsApp: \n- Mon 21 Dec Andi/); assert.match(out, /Mail: COULD NOT BE SEARCHED \(not connected\)/); assert.match(out, /Calendar: nothing found/);
  assert.match(await lookup.everywhere({ keywords: '' }, from), /^Failed/);
  asked.length = 0; await lookup.everywhere({ keywords: 'x1', places: 'mail, calendar' }, from); assert.equal(asked.length, 0);
});

// ---------- watches ----------
function watching(pages, answers) {
  watches._reset(); watches.init(tmp('watch'));
  const seen = { told: [], asked: 0 }; let now = Date.parse('2026-12-22T10:00:00+07:00');
  watches.start({
    now: () => now, tell: async (t) => { seen.told.push(t); }, think: async () => { const a = answers[Math.min(seen.asked++, answers.length - 1)]; return JSON.stringify(a); },
    browse: { read: async (u) => { const p = pages.length > 1 ? pages.shift() : pages[0]; if (p instanceof Error) throw p; return { title: 'Toko', url: u, text: p }; }, search: async () => [] },
  });
  return { seen, later: async (min) => { now += min * 60000; await watches.tick(); } };
}
const add = (a) => watches.tools.watch_page.run({ action: 'add', what: 'Sony XM5', ...a });
const long = 'Headphone Sony XM5 hitam garansi resmi, pengiriman dari Jakarta. ';
test('watch: amounts as people and shops write them', () => {
  for (const [s, n] of [['Rp1.250.000', 1250000], ['$1,299.99', 1299.99], ['1,25 juta', 1250000], ['350rb', 350000], ['Rp 99.900', 99900], ['2000000', 2000000]]) assert.equal(watches.amount(s), n, s);
});
test('watch: a price that drops is told once, an unchanged page costs no AI call', async () => {
  const { seen, later } = watching([`${long}Rp4.500.000`, `${long}Rp4.500.000`, `${long}Rp4.500.000 (12 ulasan baru)`, `${long}Rp3.999.000`], [{ price: 'Rp4.500.000', currency: 'IDR', quote: 'Rp4.500.000' }, { price: 'Rp3.999.000', currency: 'IDR', quote: 'Rp3.999.000' }]);
  assert.match(await add({ kind: 'price', url: 'toko.id/xm5' }), /Watching[\s\S]*Right now: Rp4\.500\.000/);
  await later(140); await later(140);
  assert.equal(seen.asked, 1); assert.equal(seen.told.length, 0);
  await later(140);
  assert.match(seen.told[0], /turun: Rp3\.999\.000 \(tadinya Rp4\.500\.000/);
  await later(140); assert.equal(seen.told.length, 1);
});
test('watch: what the model claims must really be on the page', async () => {
  const w = watching([`${long}Rp4.500.000`], [{ price: 'Rp1.000', quote: 'Rp1.000' }]);
  assert.match(await add({ kind: 'price', url: 'toko.id/x' }), /^Failed: not watching it/);
  const t = watching([`${long}Tiket segera dibuka 5 Januari`, `${long}Tiket segera dibuka 5 Januari!`, `${long}Beli tiket sekarang`], [{ met: false, now: 'dibuka 5 Januari', quote: 'segera dibuka 5 Januari' }, { met: true, now: 'dibuka', quote: 'penjualan sudah dibuka' }, { met: true, now: 'tiket udah dijual', quote: 'Beli tiket sekarang' }]);
  assert.match(await add({ kind: 'condition', url: 'tiket.id', until: 'tiket sudah dijual' }), /dibuka 5 Januari/);
  await t.later(70); assert.equal(t.seen.told.length, 0); // a quote that isn't there doesn't count
  await t.later(70); assert.match(t.seen.told[0], /tiket udah dijual[\s\S]*Beli tiket sekarang/);
});
test('watch: a page that stops working is said once, and tried less often', async () => {
  const bad = new Error('HTTP 403');
  const { seen, later } = watching([`${long}Rp4.500.000`, bad], [{ price: 'Rp4.500.000', quote: 'Rp4.500.000' }]);
  await add({ kind: 'price', url: 'toko.id/xm5' });
  for (let i = 0; i < 8; i++) await later(13 * 60);
  assert.equal(seen.told.length, 1); assert.match(seen.told[0], /gak bisa ngecek "Sony XM5"[\s\S]*HTTP 403/);
  assert.match(await watches.tools.watch_page.run({ action: 'remove', what: 'sony' }), /Stopped/);
});

// ---------- jobs ----------
const call = (name, args) => ({ content: '', tool_calls: [{ id: `c${Math.random()}`, function: { name, arguments: JSON.stringify(args) } }] });
const made = (() => { const f = path.join(tmp('file'), 'hasil.txt'); fs.writeFileSync(f, 'isi'); return f; })();
function job(steps, over) {
  jobs._reset(); jobs.init(tmp('jobs'));
  const seen = { sent: [], model: [], checked: [] }; let n = 0;
  jobs.start({
    model: async (m) => { seen.model.push(JSON.stringify(m)); return steps[Math.min(n++, steps.length - 1)]; }, allowed: () => true, browse: { search: async () => [{ title: 'Kopi', url: 'https://k', snippet: 'Produksi 700 ribu ton' }] },
    box: { available: () => true, file: () => ({ name: 'hasil.txt', size: 3, full: made }), run: async () => ({ code: 0, stdout: '{"kind":"text file","length":3}\nisi', stderr: '' }) },
    deliver: async (j) => { seen.sent.push([j.status, j.summary]); }, ...over(seen),
  });
  return seen;
}
const over = async () => { for (let i = 0; i < 300 && jobs._state().some((j) => ['queued', 'running'].includes(j.status)); i++) await new Promise((r) => setTimeout(r, 5)); await new Promise((r) => setTimeout(r, 10)); };
const done = call('finish', { ok: true, summary: 'beres', files: ['hasil.txt'] });
test('job: a second look sends it back once, with the sources and the files in front of it', async () => {
  const said = ['{"ok":false,"problems":["Angkanya 700 ribu ton, bukan 900"]}', '{"ok":true}'];
  const seen = job([call('search', { query: 'kopi' }), done, done], (s) => ({ check: async (m) => { s.checked.push(m[1].content); return said.shift(); } }));
  jobs.add('riset kopi', 'Kopi'); await over();
  assert.deepEqual(seen.sent, [['done', 'beres']]);
  assert.equal(seen.checked.length, 2); assert.match(seen.checked[0], /riset kopi[\s\S]*FILE hasil\.txt[\s\S]*isi[\s\S]*700 ribu ton/);
  assert.match(seen.model.at(-1), /Not sent yet[\s\S]*bukan 900/);
});
test('job: what is still wrong the second time is said, and a broken check never holds it up', async () => {
  const seen = job([done], () => ({ check: async () => '{"ok":false,"problems":["Tabelnya kosong"]}' }));
  jobs.add('x', 'X'); await over();
  assert.match(seen.sent[0][1], /beres[\s\S]*Masih kurang pas[\s\S]*Tabelnya kosong/);
  const b = job([done], () => ({ check: async () => { throw new Error('down'); } }));
  jobs.add('x', 'X'); await over();
  assert.deepEqual(b.sent, [['done', 'beres']]);
});
test('job: asks the user and waits; the answer can come by button or in the chat, or not at all', async () => {
  const q = call('ask_user', { question: 'Buat siapa dokumennya?', options: ['Bos', 'Klien'], otherwise: 'umum' });
  let asked = null;
  let looked = '';
  const a = job([q, done], () => ({ ask: async (j, t, o) => { asked = [t, o]; return 'Bos'; }, check: async (m) => { looked = m[1].content; return '{"ok":true}'; } }));
  jobs.add('dokumen', 'D'); await over();
  assert.deepEqual(asked, ['Buat siapa dokumennya?', ['Bos', 'Klien']]); assert.match(a.model[1], /The user answered: Bos/);
  assert.match(looked, /TASK:\ndokumen\n\nASKED WHILE WORKING[\s\S]*Buat siapa dokumennya\?\n  The user answered: Bos[\s\S]*SUMMARY/); // the check knows it too
  let cancelled = false;
  const b = job([q, done], () => ({ ask: () => Object.assign(new Promise(() => {}), { cancel: () => { cancelled = true; } }) }));
  jobs.add('dokumen', 'D');
  for (let i = 0; i < 100 && !jobs.waiting(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.match(jobs.promptBlock(), /Buat siapa dokumennya/);
  assert.match(await jobs.tools.long_task.run({ action: 'answer', task: 'buat klien' }), /Passed on/);
  await over(); assert.ok(cancelled); assert.match(b.model[1], /The user answered: buat klien/);
  const c = job([q, done], () => ({ ask: async () => null }));
  jobs.add('dokumen', 'D'); await over();
  assert.match(c.model[1], /No answer\. Go on with: umum/);
});
