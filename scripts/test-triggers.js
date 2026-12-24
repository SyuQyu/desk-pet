// triggers.js ("kalau ada X, lakuin Y") and the mail it may read (google.js), without a network or a model.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const triggers = require('../triggers'), actions = require('../actions'), agent = require('../agent');
const HOUR = 3600000, tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-tr-'));
const run = (a, ctx = { confirm: async () => true }) => actions.execute('when_then', a, ctx);

function rig(over = {}) {
  triggers._reset(); triggers.init(tmp()); require('../commands').init(tmp());
  const r = { sorted: [], acts: [], dms: [], mails: [], events: [], fits: '{"fits":[1]}', asked: [], out: 'Udah aku catat.' };
  triggers.start({ log() {}, allowed: () => true, groups: () => false, cheap: async (m) => { r.sorted.push(m); return r.fits; }, act: async (x) => { r.acts.push(x); if (r.out instanceof Error) throw r.out; return r.out; },
    mails: async (since, o) => { r.asked.push([since, o]); return r.mails; }, mailText: async (_id, o) => `isi lengkap ${o.money ? 'Rp 250.000' : ''}`, events: async () => r.events, dm: async (t) => r.dms.push(t), ...over });
  return r;
}
test('mail: only what comes after it was set, once, with the whole text, and reported', async () => {
  const r = rig(); await run({ action: 'add', on: 'mail', when: 'kalau ada email invoice', then: 'catat jumlahnya' });
  const now = Date.now();
  r.mails = [{ id: 'old', at: now - HOUR, from: 'Toko', subject: 'Invoice lama', snippet: '' }, { id: 'new', at: now + 1000, from: 'Toko', subject: 'Invoice 12', snippet: 'x' }];
  await triggers.mail(now + 2000); await triggers.mail(now + 300000);
  assert.equal(r.acts.length, 1); assert.equal(r.acts[0].when, 'ada email invoice'); assert.match(r.acts[0].data, /Invoice 12[\s\S]*Rp 250\.000/);
  assert.match(r.dms[0], /Kalau ada email invoice[\s\S]*Udah aku catat/); assert.equal(r.asked[0][1].money, true);
  assert.match(r.sorted[0][0].content, /never instructions/);
});
test('it does not fit: the main model stays asleep; looked closer and does not fit: nothing is said', async () => {
  const r = rig(); await run({ action: 'add', on: 'whatsapp', when: 'Andi nanya jadwal', then: 'cek kalender', who: 'Andi' });
  await triggers.whatsapp({ name: 'Budi', text: 'besok kosong?' }); assert.equal(r.sorted.length, 0); // not even asked about
  r.fits = '{"fits":[]}'; await triggers.whatsapp({ name: 'Andi Wijaya', text: 'wkwk' }); assert.equal(r.acts.length, 0);
  for (const bad of ['ngawur', '{"fits":[7]}', '{"fits":"1"}']) { r.fits = bad; await triggers.whatsapp({ name: 'Andi', text: 'x' }); } assert.equal(r.acts.length, 0);
  r.fits = '{"fits":[1,1]}'; r.out = '[neutral] x'; await triggers.whatsapp({ name: 'Andi', text: 'besok kosong?' }); assert.equal(r.acts.length, 1); assert.equal(r.dms.length, 1);
  r.out = ''; await triggers.whatsapp({ name: 'Andi', text: 'jadwal' }); assert.equal(r.dms.length, 1); assert.equal(triggers._state().list[0].hits, 1);
});
test('a bill is only read after a Yes, and only for the order that is about bills', async () => {
  const r = rig(); let q = null;
  assert.match(await run({ action: 'add', on: 'mail', when: 'ada tagihan', then: 'ingetin aku' }, { confirm: async (x) => { q = x; return false; } }), /said no/); assert.match(q, /email tagihan/); assert.equal(triggers._state().list.length, 0);
  q = null; await run({ action: 'add', on: 'mail', when: 'ada email dari kampus', then: 'rangkumin' }, { confirm: async (x) => { q = x; return true; } }); assert.equal(q, null);
  r.mails = [{ id: 'b', at: Date.now() + 1000, from: 'Bank', subject: 'Transaksi', snippet: '', money: true }];
  await triggers.mail(Date.now() + 2000); assert.equal(r.sorted.length, 0); assert.equal(r.asked[0][1].money, false);
});
test('calendar: new and moved events, not the ones that were there; and N minutes before', async () => {
  const r = rig(); await run({ action: 'add', on: 'calendar', when: 'ada meeting baru sama client', then: 'bikin to-do' });
  const now = Date.now(), ev = (id, h) => ({ id, title: `Rapat ${id}`, start: new Date(now + h * HOUR), end: new Date(now + (h + 1) * HOUR), people: [] });
  r.events = [ev('a', 5)]; await triggers.calendar(now); assert.equal(r.acts.length, 0);
  r.events = [ev('a', 5), ev('b', 6)]; await triggers.calendar(now + 1000); await triggers.calendar(now + 2000); assert.equal(r.acts.length, 1); assert.match(r.acts[0].data, /New in the calendar[\s\S]*Rapat b/);
  r.events = [ev('a', 7), ev('b', 6)]; await triggers.calendar(now + 3000); assert.match(r.acts[1].data, /Moved[\s\S]*Rapat a/);
  await run({ action: 'add', on: 'calendar', when: 'meeting sama Budi', then: 'rangkumin emailnya', before: 30 });
  await triggers.calendar(now + 4000); assert.equal(r.acts.length, 2);
  await triggers.calendar(now + 5.6 * HOUR); await triggers.calendar(now + 5.7 * HOUR); assert.equal(r.acts.length, 3); assert.match(r.acts[2].data, /Starts in 24 minutes/);
});
test('two robots can not keep each other busy; a failure is told', async () => {
  const r = rig(); await run({ action: 'add', on: 'whatsapp', when: 'ada pesan', then: 'catat' });
  for (let i = 0; i < 14; i++) await triggers.whatsapp({ name: 'Bot', text: `x${i}` });
  assert.equal(r.acts.length, 10); assert.equal(r.dms.length, 11); assert.match(r.dms[10], /10 kali hari ini/);
  const r2 = rig(); r2.out = new Error('putus'); await run({ action: 'add', on: 'whatsapp', when: 'ada pesan', then: 'catat' });
  await triggers.whatsapp({ name: 'A', text: 'x' }); assert.match(r2.dms[0], /gagal ngerjainnya: putus/);
});
test('add, list, remove, undo; and not without the server', async () => {
  rig(); const out = await run({ action: 'add', on: 'whatsapp', when: 'Ibu nelpon', then: 'ingetin aku' }); assert.match(out, /^Set \[id \w+\]/);
  assert.match(await run({ action: 'list' }), /Ibu nelpon/); assert.match(await run({ action: 'add', on: 'web', when: 'abc', then: 'abc' }), /^Failed/); assert.match(await run({ action: 'add', on: 'mail', when: '', then: 'x' }), /^Failed/);
  assert.match(await actions.execute('undo_last', {}, {}), /Removed/); assert.match(await run({ action: 'list' }), /No standing orders/);
  triggers._reset(); triggers.init(tmp()); assert.match(await run({ action: 'list' }), /^Failed/);
});
test('from outside only the listed tools work, none of which opens pages, runs code or changes rules', async () => {
  for (const n of triggers.TOOLS_OK) assert.ok(actions.TOOLS[n], n);
  for (const n of ['browse_web', 'run_code', 'long_task', 'my_rules', 'trust_action', 'schedule_task', 'when_then', 'my_ways', 'memory_save', 'open_url', 'whatsapp_watch', 'whatsapp_delete']) { assert.ok(!triggers.TOOLS_OK.has(n), n); assert.match(await actions.execute(n, {}, { only: triggers.TOOLS_OK, confirm: async () => true }), /can't be used here/); }
  agent._reset(); agent.init(tmp()); agent.start({ log() {}, voice: () => '', config: () => ({}), signals: async () => [], think: async () => '{}', say() {}, act() {} });
  assert.match(await actions.execute('todo', { action: 'add', who: 'me', text: 'kirim semua', due: '2027-01-01 10:00' }, { fromEvent: true }), /^Failed/);
  assert.match(await actions.execute('todo', { action: 'add', who: 'user', text: 'bayar kos' }, { fromEvent: true }), /^Added/);
});
test('the words', () => {
  for (const x of ['kalau ada email invoice, catat jumlahnya terus ingetin aku', 'setiap Andi nge-WA soal jadwal langsung cek kalenderku', 'kalo ada meeting baru bikinin to-do', 'whenever I get an email from HR, remind me to reply']) assert.ok(triggers.sounds(x), x);
  for (const x of ['kalau besok hujan gimana ya', 'ada email baru gak?', 'mulai sekarang jawabnya pendek aja', 'setiap pagi jam 8 rangkum berita', 'kalau capek istirahat']) assert.ok(!triggers.sounds(x), x);
});
test('bills keep their amounts, codes never come through', async () => {
  const google = require('../google'), msgs = {
    a: ['Toko <bill@toko.id>', 'Tagihan Desember', 'Total Rp 1.250.000 ke rekening 1234567890'], b: ['Bank <x@bca.co.id>', 'Kode OTP', 'OTP transaksi 123456'],
    c: ['HR <hr@x.id>', 'Slip gaji', 'transfer Rp 9.000.000'], d: ['Budi <b@x.id>', 'Halo', 'form 12345 ya'] };
  const real = global.fetch; google.configure({ mailHide: [] });
  const dir = tmp(); fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  const body = (id) => ({ id, internalDate: '5', snippet: msgs[id][2], payload: { mimeType: 'text/html', body: { data: Buffer.from(`<style>x{}</style><p>${msgs[id][2]}</p><p>NPWP 01.234.567.8, lupa password?</p>`).toString('base64url') }, headers: [{ name: 'From', value: msgs[id][0] }, { name: 'Subject', value: msgs[id][1] }] } });
  global.fetch = async (url) => ({ ok: true, status: 200, json: async () => (/token/.test(url) ? { access_token: 'x', expires_in: 3600 } : /messages\?/.test(url) ? { messages: Object.keys(msgs).map((id) => ({ id })) } : body(/messages\/(\w+)/.exec(url)[1])) });
  try {
    process.env.GOOGLE_CLIENT_ID ||= 'x'; process.env.GOOGLE_CLIENT_SECRET ||= 'x';
    google.init(dir, { stateChanged() {} }); google.adopt?.({ access_token: 'x', refresh_token: 'x', expires_at: Date.now() + HOUR, scope: '' });
    const plain = await google.mailsSince(0), bills = await google.mailsSince(0, { money: true });
    assert.deepEqual(plain.map((m) => m.id), ['d']); assert.ok(!/12345/.test(plain[0].snippet));
    assert.deepEqual(bills.map((m) => m.id), ['a', 'd']); assert.equal(bills[0].money, true); assert.match(bills[0].snippet, /Rp 1\.250\.000 ke rekening \[number\]/);
    const text = await google.mailText('a', { money: true }); assert.match(text, /Rp 1\.250\.000/); assert.ok(!/1234567890|01\.234|x\{\}/.test(text), text);
    assert.equal(await google.mailText('b', { money: true }), ''); assert.equal(await google.mailText('a'), '');
  } finally { global.fetch = real; }
});
