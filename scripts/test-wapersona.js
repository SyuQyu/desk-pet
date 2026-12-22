// wapersona.js: measured habits, examples, polishing a draft, learning; whatsapp.js answers().
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { answers } = require('../whatsapp');

const mine = ['gw otw', 'wkwkwk iya', 'gas ntar malem', 'gk bisa gw lg kerja', 'udh gw kirim', 'bentar gw cek', 'lu dimana', 'ok', 'mantap wkwk', 'ntar gw kabarin', 'lu udh makan blm', 'iyaa'];
function fresh() {
  for (const m of ['../wapersona', '../store']) delete require.cache[require.resolve(m)];
  const p = require('../wapersona');
  p.init(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-persona-')));
  return p;
}

test('card: measures how they type', () => {
  const c = fresh().card(mine);
  assert.equal(c.lower, 1); assert.equal(c.period, 0); assert.equal(c.emoji, 0);
  assert.deepEqual(c.pronouns.slice(0, 2), ['gw', 'lu']);
  assert.ok(c.median <= 4);
});

test('polish: puts a neat draft back into their habits, keeps bubbles', () => {
  const p = fresh(); const c = p.card(mine);
  assert.equal(p.polish('"Iya, gw otw. 😊"', c), 'iya, gw otw');
  assert.equal(p.polish('Bentar\ngw cek dulu.', c), 'bentar / gw cek dulu');
  assert.equal(p.polish('Hmm...', c), 'hmm...');
  assert.equal(p.polish('Iya, Bu.', null), 'Iya, Bu.');
});

test('answers: their messages in a row, then the user\'s in a row', () => {
  const T = 1766000000;
  const m = (fromMe, body, min, type = 'chat') => ({ fromMe, body, type, timestamp: T + min * 60 });
  const out = answers([m(true, 'awal', 0), m(false, 'bro', 1), m(false, 'jadi gak?', 1), m(true, 'jadi', 2), m(true, 'jam 7', 2), m(false, '', 3, 'image'), m(true, 'dari hana', 4), m(false, 'oi', 5), m(true, 'telat banget', 5 + 13 * 60)], (t) => t === 'dari hana');
  assert.deepEqual(out.map((x) => [x.them, x.me]), [['bro / jadi gak?', 'jadi / jam 7']]);
});

test('examples: the closest answer comes last, the same person counts for more', () => {
  const p = fresh();
  p.setHistory({ samples: mine.map((text) => ({ chatId: 'a', text })), pairs: [
    { chatId: 'b', them: 'futsal jam berapa', me: 'jam 7' }, { chatId: 'a', them: 'lagi apa', me: 'kerja' }, { chatId: 'c', them: 'makasih ya', me: 'yoi' }] });
  assert.equal(p.examples('x', 'besok futsal jam berapa?').at(-1).me, 'jam 7');
  assert.equal(p.examples('a', 'udah makan?').at(-1).me, 'kerja');
  assert.equal(p.forChat('a', 'halo').same.length, 12);
});

test('learn: only real differences are kept; hers are never samples; rules survive a new profile', () => {
  const p = fresh();
  assert.equal(p.learn({ chatId: 'a', them: 'x', draft: 'Oke', wrote: 'oke' }), false);
  assert.equal(p.learn({ chatId: 'a', them: 'x', draft: 'baik', wrote: 'gas' }), true);
  assert.equal(p.forChat('a', 'x').fixes[0].wrote, 'gas');
  p.noteSent('satu / dua'); assert.ok(p.wasSent('dua')); assert.ok(!p.wasSent('tiga'));
  p.setRule('a', 'Bos', 'formal'); p.setPerson('a', 'Bos', { relation: 'boss', tone: 'polite' });
  assert.match(p.personText(p.forChat('a', '').person), /boss[\s\S]*formal/);
});

test('sensitive: money, codes and emergencies are left to the user', () => {
  const { sensitive } = fresh();
  for (const t of ['bisa minjem duit gak', 'kirim kode otp nya dong', 'tf 50rb ya', 'ini urgent']) assert.ok(sensitive(t), t);
  for (const t of ['lagi dimana', 'jadi futsal gak', 'wkwk iya']) assert.ok(!sensitive(t), t);
});

test('personal: questions only the user can answer are spotted, small talk is not', () => {
  const { personal } = fresh();
  for (const t of ['lagi dimana', 'udah makan belum', 'besok jadi gak', 'nanti malem mabar yuk', 'kerjaan itu gimana jadinya', 'jam brp ketemu']) assert.ok(personal(t), t);
  for (const t of ['wkwkwk gila sih itu', 'makasih yaa', 'gw lagi pusing banget', 'liat ini deh lucu']) assert.ok(!personal(t), t);
});
