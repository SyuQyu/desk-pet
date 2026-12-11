// node --test scripts/test-clipboard.js — clipboard.js request parsing, language guess, secret refusal
// and the copy-back flow, with a fake clipboard and a fake model. All keys below are made up.
const test = require('node:test');
const assert = require('assert');
const clip = require('../clipboard');
const guard = require('../secretguard');

test('requests the clipboard helper takes', () => {
  const yes = {
    'Hana, terjemahin': ['translate', null, false],
    'terjemahin dong': ['translate', null, false],
    'translate this to English': ['translate', 'English', false],
    'terjemahin ini ke bahasa jepang': ['translate', 'Japanese', false],
    'translate into korean and copy it': ['translate', 'Korean', true],
    'rangkumin ini': ['summarize', null, false],
    'summarize this please': ['summarize', null, false],
    'jelasin': ['explain', null, false],
    'jelasin maksudnya dong': ['explain', null, false],
    'explain this': ['explain', null, false],
    'benerin grammar-nya': ['fix', null, false],
    'benerin grammarnya terus copy-in': ['fix', null, true],
    'fix the grammar': ['fix', null, false],
    'proofread this': ['fix', null, false],
    'rangkumin teks yang aku copy': ['summarize', null, false],
    'jelasin yang barusan aku copy tentang kontrak kerja': ['explain', null, false],
  };
  for (const [t, [action, target, copyIn]] of Object.entries(yes)) {
    assert.deepStrictEqual(clip.parseRequest(t), { action, target, copyIn }, t);
  }
});

test('requests that belong elsewhere', () => {
  for (const t of [
    'rangkumin halaman ini', 'jelasin error ini', 'translate this page', 'rangkumin video tiktok ini',
    'jelasin dong kenapa langit biru', 'explain quantum physics', 'translate hello to japanese',
    'fix my wifi', 'cek ini', 'check this', 'buka chrome', 'rangkumin email dari bos', 'halo hana',
  ]) assert.strictEqual(clip.parseRequest(t), null, t);
});

test('language guess', () => {
  assert.strictEqual(clip.detectLang('Aku mau pergi ke pasar besok, kamu ikut nggak?'), 'id');
  assert.strictEqual(clip.detectLang('I think we should ship this on Friday if the tests pass.'), 'en');
  assert.strictEqual(clip.detectLang('12345'), null);
  assert.strictEqual(clip.commandLang('terjemahin'), 'id');
  assert.strictEqual(clip.commandLang('translate this to English'), 'en');
});

test('long text is cut at a sentence end', () => {
  const s = 'One sentence here. '.repeat(500);
  const r = clip.clean(s, 1000);
  assert.ok(r.cut && r.text.length <= 1000 && r.text.endsWith('.'));
  assert.deepStrictEqual(clip.clean('  hi \r\n\r\n\r\n there '), { text: 'hi\n\n there', cut: false });
});

test('secrets in copied text', () => {
  const fake = {
    'OpenAI/OpenRouter key': 'sk-or-v1-0123456789abcdef0123456789abcdef0123',
    'GitHub token': 'ghp_FAKEfakeFAKEfake0123456789abcd',
    'private key': '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----',
    'password or key': 'password: hunter2butlonger',
    password: 'Tr0ub4dor&3xyz',
  };
  for (const [kind, s] of Object.entries(fake)) assert.strictEqual(guard.textSecret(s), kind, s);
  for (const s of ['Aku mau pergi ke pasar besok.', 'https://example.com/some/long/path/with/a1b2c3d4e5f6g7h8i9j0k1l2m3n4', 'HelloWorld', 'name@example.com'])
    assert.strictEqual(guard.textSecret(s), null, s);
});

const fakeModel = (reply) => {
  const calls = [];
  return { calls, complete: async (feature, body) => { calls.push({ feature, body }); return { choices: [{ message: { content: reply } }] }; } };
};
const deps = (text, model, extra = {}) => {
  const box = { text };
  return { box, d: { read: async () => box.text, write: (t) => { box.text = t; }, hasOther: async () => false, complete: model.complete, key: 'x', cfg: { ai: { toolModel: 'cheap/model' } }, log: () => {}, ...extra } };
};

test('a fake key is refused and nothing is sent', async () => {
  const m = fakeModel('should not be called');
  const { d } = deps('my key is sk-proj-FAKEfake0123456789FAKEfake0123456789', m);
  const r = await clip.run({ action: 'translate', lang: 'id' }, {}, d);
  assert.strictEqual(m.calls.length, 0);
  assert.strictEqual(r.refused, 'OpenAI/OpenRouter key');
  assert.match(r.text, /nggak bakal kirim/);
});

test('ID text translates to English by default, short result is said', async () => {
  const m = fakeModel('I am going to the market tomorrow.');
  const { d, box } = deps('Aku mau ke pasar besok.', m);
  const r = await clip.run({ action: 'translate' }, {}, d);
  assert.strictEqual(m.calls[0].feature, 'clipboard');
  assert.strictEqual(m.calls[0].body.model, 'cheap/model');
  assert.match(m.calls[0].body.messages[0].content, /into English/);
  assert.match(r.text, /It means: "I am going/);
  assert.strictEqual(box.text, 'Aku mau ke pasar besok.'); // clipboard untouched
});

test('long result: asks before overwriting the clipboard', async () => {
  const long = 'Kalimat yang panjang sekali untuk diterjemahkan. '.repeat(6);
  const m = fakeModel('A very long sentence to be translated. '.repeat(6));
  const asked = [];
  let { d, box } = deps('A very long sentence to be translated. '.repeat(6), fakeModel(long));
  let r = await clip.run({ action: 'translate', lang: 'id' }, { confirm: async (q) => { asked.push(q); return true; } }, d);
  assert.match(asked[0], /copy ke clipboard/);
  assert.strictEqual(box.text, long.trim());
  assert.match(r.text, /udah aku copy ya/);
  ({ d, box } = deps('Kalimat yang panjang sekali. '.repeat(10), m));
  r = await clip.run({ action: 'translate' }, { confirm: async () => false }, d);
  assert.strictEqual(box.text, 'Kalimat yang panjang sekali. '.repeat(10)); // said no: untouched
  assert.ok(r.long && r.text.includes('A very long sentence'));
});

test('copy-in copies without asking; fix that changes nothing says so', async () => {
  let { d, box } = deps('i has went to school yesterday', fakeModel('I went to school yesterday.'));
  const r = await clip.run({ action: 'fix', copyIn: true }, { confirm: async () => { throw new Error('asked'); } }, d);
  assert.strictEqual(box.text, 'I went to school yesterday.');
  assert.ok(r.copied);
  ({ d } = deps('This is fine.', fakeModel('This is fine.')));
  assert.match((await clip.run({ action: 'fix' }, {}, d)).text, /already fine/);
});

test('summarize answers in character with an emotion; empty clipboard', async () => {
  const { d } = deps('Long English article about the economy and inflation in 2026.', fakeModel('[thinking] Basically, prices went up.'));
  const r = await clip.run({ action: 'summarize', lang: 'en' }, {}, d);
  assert.deepStrictEqual([r.emotion, r.text, r.action], ['thinking', 'Basically, prices went up.', 'clipboard_summarize']);
  const e = deps('   ', fakeModel('x'));
  assert.match((await clip.run({ action: 'explain', lang: 'id' }, {}, e.d)).text, /kosong/);
});
