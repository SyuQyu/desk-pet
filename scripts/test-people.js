const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const people = require('../people'), pcfiles = require('../pcfiles'), intent = require('../intent');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-people-'));
pcfiles._system([]); // the test folders are in the temp folder, which is inside AppData
const DAY = 86400000, ago = (h) => Date.now() - h * 3600000;
const CHAT = [
  { fromMe: false, at: ago(30), text: 'besok aku kirim kontraknya ya' }, { fromMe: true, at: ago(29), text: 'oke, gw bayar jumat' },
  { fromMe: false, at: ago(28), text: 'rek 1234567890 ya, jadi ikut sabtu ga?' },
];
const NOTE = { who: 'rekan kerja', now: 'Lagi urus kontrak, rek 1234567890.', topics: [{ what: 'kontrak', n: 1 }, { what: 'hantu', n: 99 }],
  theyPromised: [{ what: 'kirim kontrak', n: 1 }, { what: 'bayar jumat', n: 2 }], userPromised: [{ what: 'bayar jumat', n: 2 }, { what: 'password wifi abc', n: 2 }], openQuestion: { what: 'ikut sabtu ga', n: 3 } };
const chats = [{ chatId: 'r@c.us', name: 'Rina Dewi' }, { chatId: 'a1@c.us', name: 'Andi Kantor' }, { chatId: 'a2@c.us', name: 'Andi Futsal' }, { chatId: 'g@g.us', name: 'Rina Fans', isGroup: true }];
function world(over = {}) {
  people._reset(); people.init(tmp());
  const seen = { think: 0, mail: [] };
  people.start({ log() {}, allowed: () => true, ready: () => true, chats: async (q) => chats.filter((c) => q.split(' ').every((w) => c.name.toLowerCase().includes(w))), recent: async () => CHAT,
    busiest: async () => [chats[0]], think: async (m) => { seen.think++; seen.prompt = m[1].content; return JSON.stringify(NOTE); },
    mail: async (q) => { seen.mail.push(q); return { items: [] }; }, events: async () => [{ title: 'Demo sama Rina', start: new Date(Date.now() + DAY), people: [] }], ...over });
  return seen;
}
const run = (a) => people.tools.person_note.run(a);
test('people: a note keeps only what the right person really wrote', async () => {
  const seen = world(), r = await run({ action: 'look', name: 'Rina' });
  assert.match(r, /Rina Dewi: rekan kerja/); assert.match(r, /They promised the user:\n- kirim kontrak/);
  assert.ok(!/They promised[^]*bayar jumat[^]*The user promised/.test(r), 'the user\'s own promise is not theirs');
  assert.match(r, /The user promised them:\n- bayar jumat/);
  assert.ok(!/hantu|password|1234567890/.test(r)); assert.ok(!seen.prompt.includes('1234567890'), 'numbers never reach the model');
  assert.match(r, /ikut sabtu/); assert.match(r, /Coming up together/);
  await run({ action: 'look', name: 'rina' });
  assert.equal(seen.think, 1, 'nothing new in the chat: not written again');
});
test('people: two Andis are asked about, groups are left out, nobody is made up', async () => {
  world();
  assert.match(await run({ action: 'look', name: 'Andi' }), /more than one person.*Andi Kantor, Andi Futsal/);
  assert.match(await run({ action: 'look', name: 'Joko' }), /^Failed: nothing about "Joko"/);
});
test('people: mail is only read for a full name or a known address', async () => {
  const seen = world();
  await run({ action: 'remember', name: 'Rina Dewi', note: 'manajer gw', email: 'Rina@Contoh.id' });
  const r = await run({ action: 'look', name: 'Rina' });
  assert.match(seen.mail[0], /from:rina@contoh\.id/); assert.match(r, /manajer gw/);
  assert.match(await run({ action: 'remember', name: 'Rina', note: 'password dia abc' }), /^Failed/);
});
test('people: promises of everybody, and the prompt block only for people who are named', async () => {
  world();
  const r = await run({ action: 'promises' });
  assert.match(r, /Promised TO the user:\n- Rina Dewi: kirim kontrak/); assert.match(r, /Promised BY the user:\n- Rina Dewi: bayar jumat/);
  assert.match(people.promptBlock('rina gimana ya'), /Rina Dewi: rekan kerja/);
  assert.equal(people.promptBlock('besok hujan ga'), '');
  assert.match(await run({ action: 'forget', name: 'Rina' }), /Threw away/); assert.equal(people.promptBlock('rina gimana ya'), '');
});
test('people: rubbish from the model does not replace an old note', async () => {
  let bad = false, n = 0;
  world({ think: async () => (bad ? 'sorry' : JSON.stringify(NOTE)), recent: async () => (n++ ? [...CHAT, { fromMe: false, at: Date.now(), text: 'halo' }] : CHAT) });
  await run({ action: 'look', name: 'Rina' }); bad = true;
  const real = Date.now; Date.now = () => real() + 3600000;
  try { assert.match(await run({ action: 'look', name: 'Rina' }), /kirim kontrak/); } finally { Date.now = real; }
});

test('PC files: only from picked folders, on the real path, and never secrets', async () => {
  const d = tmp(), out = tmp(), cfg = { files: { folders: [d] } };
  const put = (p, t = 'x') => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, t); return p; };
  const cv = put(path.join(d, 'CV 2026.pdf')), other = put(path.join(out, 'gaji.pdf'));
  assert.ok(pcfiles.allowed(cv, cfg).path);
  assert.match(pcfiles.allowed(cv, {}).error, /hasn't picked/);
  assert.match(pcfiles.allowed(other, cfg).error, /isn't in a folder/);
  assert.match(pcfiles.allowed(path.join(d, '..', path.basename(out), 'gaji.pdf'), cfg).error, /isn't in a folder/);
  for (const n of ['.env', 'server.pem', 'passwords.xlsx', 'kata sandi.txt', 'id_rsa', '.ssh/config', 'api-key.txt', 'data.kdbx']) assert.match(pcfiles.allowed(put(path.join(d, n)), cfg).error, /passwords, keys/, n);
  let linked = false; try { fs.symlinkSync(out, path.join(d, 'link'), 'junction'); linked = true; } catch {}
  if (linked) assert.match(pcfiles.allowed(path.join(d, 'link', 'gaji.pdf'), cfg).error, /isn't in a folder/);
  assert.match(pcfiles.allowed(d, cfg).error, /folder, not a file/);
  put(path.join(d, 'big.zip')); fs.truncateSync(path.join(d, 'big.zip'), 11 * 1024 * 1024);
  assert.match(pcfiles.allowed(path.join(d, 'big.zip'), cfg).error, /9\.5 MB/);
});
test('PC files: whole drives, the user folder, app folders and her own folder can\'t be picked', () => {
  const root = path.parse(process.cwd()).root;
  for (const p of [root, os.homedir(), path.join(__dirname, '..'), path.join(__dirname, '..', 'data-none')]) assert.ok(pcfiles.badFolder(p), p);
  const sys = tmp(); pcfiles._system([sys]);
  fs.mkdirSync(path.join(sys, 'app')); assert.match(pcfiles.badFolder(path.join(sys, 'app')), /Windows or to apps/); pcfiles._system([]);
  assert.equal(pcfiles.badFolder(tmp()), null);
});
test('PC files: the tool sends the bytes on, a bare name only when one file fits', async () => {
  const d = fs.realpathSync(tmp()), f = path.join(d, 'CV.pdf'); fs.writeFileSync(f, 'isi');
  pcfiles.configure(() => ({ files: { folders: [d] } }));
  const got = [], ctx = { sendPcFile: async (b, n) => got.push([String(b), n]) };
  const one = pcfiles.tools(() => [{ path: f }]).pc_file, two = pcfiles.tools(() => [{ path: f }, { path: f }]).pc_file;
  assert.match(await one.run({ action: 'send', path: f }, ctx), /^Sent CV\.pdf/); assert.deepEqual(got[0], ['isi', 'CV.pdf']);
  assert.match(await one.run({ action: 'read', path: 'CV.pdf' }, ctx), /^Read CV\.pdf/);
  assert.match(await two.run({ action: 'send', path: 'CV' }, ctx), /^Failed: more than one/);
  assert.match(await one.run({ action: 'send', path: f }, {}), /^Failed/);
  pcfiles.configure(() => null);
});

test('intent: what takes thinking goes to the stronger model, plain things don\'t', () => {
  for (const t of ['cek besok gw kosong jam berapa yang minimal 2 jam, terus wa Rina ajak ketemu di awal jam itu', 'cek email, kalo ada undangan masukin ke kalender, tapi kalo bentrok jangan dimasukin semuanya']) assert.ok(intent.plainlyHard(t), t);
  for (const t of ['volume laptop jadiin 30', 'capek banget hari ini', 'besok jam 9 ingetin bayar kos', 'wkwkwk']) assert.ok(!intent.plainlyHard(t) && !intent.FORCE.test(t), t);
  assert.ok(intent.FORCE.test('pikirin baik-baik dulu ya'));
  assert.deepEqual(intent.parse('{"act":true,"area":"person","hard":true}'), { act: true, area: 'person', hard: true });
});
