// Rules that can go back (rules.js), clashes and the weekly look back (selfcheck.js), saved ways (ways.js), practice
// on old chats (practice.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const rules = require('../rules'), selfcheck = require('../selfcheck'), ways = require('../ways'), practice = require('../practice');
const persona = require('../wapersona'), commands = require('../commands'), actions = require('../actions'), held = require('../held'), reports = require('../reports');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-sc-')), DAY = 86400000;
const at = (s) => Date.parse(`${s}:00+07:00`);
const yes = { confirm: async () => true };
const texts = () => rules.list().map((r) => r.text);

function freshRules(...list) { rules._reset(); rules.init(tmp()); commands.init(tmp()); for (const [t, w] of list) rules.add(t, w); }

test('rules: back to before the last change, to yesterday, and "batalin"', async () => {
  freshRules(['Panggil aku Pandu']); const run = (a) => actions.execute('my_rules', a, yes);
  await run({ action: 'add', rule: 'Jawab pendek aja' }); await run({ action: 'remove', rule: '1' }); assert.deepEqual(texts(), ['Jawab pendek aja']);
  assert.match(await run({ action: 'restore' }), /Back again: "Panggil aku Pandu"/); assert.equal(texts().length, 2);
  await run({ action: 'add', rule: 'Pakai emoji di WhatsApp', where: 'whatsapp' }); await run({ action: 'list' });
  assert.match(await actions.execute('undo_last', {}, yes), /back to how they were/); assert.equal(texts().length, 2);
  assert.match(await run({ action: 'history' }), /ditambah/); assert.match(await run({ action: 'restore', rule: 'zzz' }), /^Failed/);
  const v = rules.versions(); for (const x of v) x.at -= DAY; assert.match(await run({ action: 'restore', rule: 'yesterday' }), /nothing changed since yesterday/);
  rules.add('Aturan hari ini saja'); rules.add('Satu lagi hari ini'); assert.match(await run({ action: 'restore', rule: 'kemarin' }), /Gone/); assert.equal(texts().length, 2);
});
test('rules: a full list says so instead of forgetting the oldest', async () => {
  freshRules(); const w = ['kopi', 'teh', 'susu', 'roti', 'nasi', 'mie', 'sate', 'soto']; for (let i = 0; i < 40; i++) rules.add(`Soal ${w[i % 8]}${i} bagian${i} selalu nomor${i}`);
  assert.equal(rules.list().length, 40); assert.match(await actions.execute('my_rules', { action: 'add', rule: 'yang keempat puluh satu berbeda' }, yes), /^Failed: there are 40/); assert.equal(rules.list().length, 40);
});

function check(answer) {
  selfcheck._reset(); selfcheck.init(tmp()); const r = { dms: [], props: [], prompts: [] };
  const h = { log() {}, ready: () => true, think: async (m) => { r.prompts.push(m); return answer; }, dm: async (t) => r.dms.push(t), propose: async (x) => r.props.push(x) };
  selfcheck.start(h); return r;
}
test('tidy: the older one goes when it is plain, shown before and after, and can come back', async () => {
  freshRules(['Jawab panjang dan detail'], ['Panggil aku Pandu'], ['Jawab maksimal dua kalimat']);
  const r = check('{"pairs":[{"older":3,"newer":1,"kind":"clash","sure":true,"why":"panjang lawan pendek"}]}'); // numbers the wrong way round: the list decides
  await selfcheck.tidy(); assert.deepEqual(texts(), ['Panggil aku Pandu', 'Jawab maksimal dua kalimat']);
  assert.match(r.dms[0], /~~Jawab panjang dan detail~~/); rules.restore('last'); assert.equal(texts().length, 3);
});
test('tidy: not sure means asking once; different places and nonsense change nothing', async () => {
  freshRules(['Jawab santai banget'], ['Jawab sopan dan rapi'], ['Tanpa emoji sama sekali', 'whatsapp'], ['Pakai emoji yang banyak', 'chat']);
  let r = check('{"pairs":[{"older":1,"newer":2,"kind":"clash","sure":false}]}'); await selfcheck.tidy(); await selfcheck.tidy();
  assert.equal(r.props.length, 1); assert.equal(r.props[0].tool, 'my_rules'); assert.equal(texts().length, 4);
  await actions.execute('my_rules', r.props[0].args, yes); assert.ok(!texts().includes('Jawab santai banget'));
  freshRules(['Tanpa emoji sama sekali', 'whatsapp'], ['Pakai emoji yang banyak', 'chat']);
  for (const a of ['{"pairs":[{"older":1,"newer":2,"kind":"clash","sure":true}]}', '{"pairs":[{"older":1,"newer":9,"kind":"same","sure":true},{"older":1,"newer":1,"kind":"same","sure":true}]}', 'hm', '{"pairs":"x"}']) { r = check(a); await selfcheck.tidy(); assert.deepEqual([texts().length, r.dms.length, r.props.length], [2, 0, 0], a); }
});
test('tidy: a rule for some cases is an exception, no clash; an empty list may be bare', async () => {
  freshRules(['Jawab pendek aja'], ['Kalau soal kerjaan jawab lengkap']);
  for (const sure of [true, false]) { const r = check(JSON.stringify({ pairs: [{ older: 1, newer: 2, kind: 'clash', sure }] })); assert.equal(await selfcheck.tidy(), '0 dropped, 0 asked'); assert.equal(texts().length + r.props.length, 2); }
  check('[]'); assert.equal(await selfcheck.tidy(), '0 dropped, 0 asked');
});
test('tidy runs half an hour after a change, by day, and not again without one', async () => {
  freshRules(['Satu dua tiga'], ['Empat lima enam']); const r = check('{"pairs":[]}'), c = rules.updatedAt(), day = at(`${new Date(c).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' })}T10:00`) + 2 * DAY;
  await selfcheck.tick(day - 8 * 3600000); assert.equal(r.prompts.length, 0); // 02:00
  await selfcheck.tick(day); await selfcheck.tick(day + 3600000); assert.equal(r.prompts.filter((m) => /lasting rules/.test(m[0].content)).length, 1); assert.equal(r.dms.length, 0);
});

const week = () => {
  persona._reset(); persona.init(tmp()); freshRules();
  for (let i = 0; i < 3; i++) persona.learn({ chatId: 'a', them: `m${i}`, draft: `baik kak ${i}`, wrote: `y${i}` });
  persona.learn({ chatId: 'a', them: 'latihan', draft: 'x1', wrote: 'x2', practice: true });
  commands.record('email_send', { id: 'd' }, 'The user said no.', 'x'); commands.record('open_app', { name: 'z' }, 'Opened z.', 'x');
};
test('weekly: patterns with real cases become questions, at most three; the rest is dropped', async () => {
  week(); assert.equal(selfcheck.material().length, 4);
  const p = (o) => ({ cases: [1, 2], what: 'Kamu selalu ganti "kak"', fix: 'rule', where: 'whatsapp', text: 'Jangan pakai kak', ...o });
  let r = check(JSON.stringify({ patterns: [p(), p({ cases: [1] }), p({ cases: [2, 99, 2] }), p({ text: 'Langsung kirim tanpa nanya' }), p({ fix: 'hapus' }), p({ fix: 'tell', text: 'Login lagi ya' })] }));
  assert.equal(await selfcheck.weekly(), '2 pattern(s)'); assert.equal(r.props.length, 1); assert.deepEqual(r.props[0].args, { action: 'add', rule: 'Jangan pakai kak', where: 'whatsapp' });
  assert.match(r.dms[0], /Login lagi ya/); assert.equal(rules.list().length, 0); // nothing by itself
  r = check(JSON.stringify({ patterns: [1, 2, 3, 4].map((n) => p({ text: `Aturan nomor ${n}` })) })); await selfcheck.weekly(); assert.equal(r.props.length, 3);
  for (const a of ['{"patterns":[]}', 'x']) { r = check(a); await selfcheck.weekly(); assert.equal(r.dms.length, 0); }
  persona._reset(); persona.init(tmp()); commands.init(tmp()); r = check('{}'); assert.equal(await selfcheck.weekly(), 'nothing to look at'); assert.equal(r.prompts.length, 0);
});
test('weekly comes on Sunday evening, once', async () => {
  week(); const r = check('{"patterns":[]}'); const n = () => r.prompts.filter((m) => /looking back/.test(m[0].content)).length;
  await selfcheck.tick(at('2026-12-26T18:30')); assert.equal(n(), 0); const sunday = at('2026-12-27T18:30'); await selfcheck.tick(sunday); await selfcheck.tick(sunday + 600000); assert.equal(n(), 1);
});

test('ways: saved after a Yes that shows all of it, found by its words, changed and put back', async () => {
  ways._reset(); ways.init(tmp()); let q = null; const run = (a, ok = true) => actions.execute('my_ways', a, { confirm: async (x) => { q = x; return ok; } });
  const steps = '1. Ambil acara minggu ini dari kalender\n2. Tabel tiga kolom\n3. Kirim docx';
  assert.match(await run({ action: 'save', name: 'laporan mingguan', when: 'bikin laporan mingguan buat bos', steps }, false), /said no/); assert.equal(ways.list().length, 0); assert.ok(q.includes(steps));
  await run({ action: 'save', name: 'laporan mingguan', when: 'bikin laporan mingguan buat bos', steps }); await run({ action: 'save', name: 'caption tiktok', when: 'nulis caption video', steps: '1. Pendek\n2. Tanpa tagar' });
  assert.match(ways.promptBlock('bikinin laporan mingguan dong'), /Tabel tiga kolom[\s\S]*"caption tiktok"/); assert.doesNotMatch(ways.promptBlock('besok ada apa aja'), /Tabel tiga/); assert.match(ways.promptBlock('laporan mingguan', { canRead: false }), /Tabel/);
  await run({ action: 'save', name: 'Laporan Mingguan', steps: '1. Cuma satu halaman, titik' }); assert.match(q, /^Ubah cara/); assert.equal(ways.list().length, 2); assert.match(await run({ action: 'read', name: 'laporan' }), /satu halaman/);
  assert.match(await run({ action: 'back', name: 'laporan' }), /Tabel tiga/); assert.match(await run({ action: 'save', name: 'x y', steps: 'a'.repeat(1400) }), /^Failed: 1400/); assert.match(await run({ action: 'read', name: 'zzz' }), /^Failed/);
  await run({ action: 'delete', name: '2' }); assert.equal(ways.list().length, 1);
  const other = ways.exportState(); assert.equal(ways.merge({ updated: 1, ways: [] }), false); assert.equal(ways.merge({ updated: other.updated + 1, ways: [] }), true); assert.equal(ways.list().length, 0);
  for (const x of ['simpen cara ini ya', 'lain kali laporannya kayak gini', 'inget langkah-langkahnya', 'pake cara yang kemarin']) assert.ok(ways.sounds(x), x);
  for (const x of ['gimana cara masak nasi', 'simpen lagu ini', 'jawabnya pendek aja']) assert.ok(!ways.sounds(x), x);
});

test('practice: never sees the answer or anything after it; the judge doesn\'t know who wrote what', async () => {
  persona._reset(); persona.init(tmp()); const T = 1e12, conv = { a: [], b: [] }, pairs = [], samples = [];
  for (let i = 0; i < 12; i++) for (const c of ['a', 'b']) { const t = T + i * 60000; conv[c].push({ fromMe: false, at: t, text: `tanya ${c}${i}` }, { fromMe: true, at: t + 20000, text: `jawab ${c}${i}` }); pairs.push({ chatId: c, them: `tanya ${c}${i}`, me: `jawab ${c}${i}`, at: t }); samples.push({ chatId: c, at: t + 20000, text: `jawab ${c}${i}` }); }
  pairs.push({ chatId: 'c', them: 'transfer berapa', me: 'lima puluh ribu', at: T + 9e6 }); persona.setHistory({ samples, pairs }); persona.setPerson('a', 'A', { relation: 'teman', now: 'BOCORAN' });
  practice._reset(); practice.init(tmp()); const seen = [], judged = [], dms = [];
  practice.start({ log() {}, allowed: () => true, nameOf: async (c) => c.toUpperCase(), recent: async (c) => conv[c], models: () => ['x/satu', 'y/dua'], dm: async (t) => dms.push(t),
    draft: async (x) => { seen.push(x); return { text: `draf ${x.model}` }; }, judge: async (m) => { judged.push(m[1].content); return '{"drafts":[{"meaning":8,"style":4,"gap":"style"},{"meaning":2,"style":9,"gap":"facts"}]}'; } });
  const r = await practice.run({ count: 4 }, () => 0.9);
  assert.equal(r.rows.length, 4); assert.ok(Object.values(r.rows.reduce((a, x) => ({ ...a, [x.name]: (a[x.name] || 0) + 1 }), {})).every((n) => n <= 2));
  for (const x of seen) {
    const last = x.conversation.at(-1), n = Number(/\d+$/.exec(last.text)[0]); assert.equal(last.fromMe, false);
    const all = JSON.stringify([x.who.pairs, x.who.same, x.who.other, x.conversation, x.who.person]); assert.ok(!/BOCORAN|transfer/.test(all));
    for (let k = n; k < 12; k++) for (const c of ['a', 'b']) assert.ok(!all.includes(`jawab ${c}${k}"`), `jawab ${c}${k} leaked`);
  }
  assert.ok(judged.every((j) => !/satu"|model/i.test(j))); assert.deepEqual(r.totals.map((t) => [t.meaning, t.style]), [[8, 4], [2, 9]]); assert.equal(r.learned, 4); assert.equal(persona._state().fixes.every((f) => f.practice), true);
  const text = practice.report(r); assert.match(text, /satu\*\*: isi 8\/10, gaya 4\/10/); assert.match(text, /> Kamu: jawab/);
  assert.match(await actions.execute('practice_replies', { action: 'run', count: 3 }, yes), /^Started/); await new Promise((x) => setTimeout(x, 30)); assert.match(dms[0], /Latihan bales WA/);
  assert.match(await actions.execute('practice_replies', { action: 'history' }, yes), /satu meaning/);
});
test('learning by practice never pushes out what the user taught', () => {
  persona._reset(); persona.init(tmp()); for (let i = 0; i < 50; i++) persona.learn({ chatId: 'a', them: 'x', draft: `d${i}`, wrote: `w${i}` });
  for (let i = 0; i < 40; i++) persona.learn({ chatId: 'a', them: 'x', draft: `p${i}`, wrote: `q${i}`, practice: true });
  const f = persona._state().fixes; assert.equal(f.filter((x) => x.practice).length, 10); assert.equal(f.filter((x) => !x.practice).length, 50);
});
test('the reports remind of open questions', async () => {
  held._reset(); held.init(tmp()); held.start(); held.make({ tool: 'email_send', args: {}, q: 'Kirim email ini?\nKe: bos' });
  reports._reset(); reports.init(tmp()); reports.start({ log() {}, events: async () => [], waiting: async () => [], work: async () => [], think: async () => '', dm: async () => true });
  assert.match(await reports.morning(), /Nunggu jawaban kamu[\s\S]*Kirim email ini\? Ke: bos/); assert.match(await reports.evening(), /Nunggu jawaban kamu/);
});
