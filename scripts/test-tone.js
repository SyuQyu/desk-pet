// How she sounds in plain talk (tone.js), and the chat model answering without thinking first (usage.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const tone = require('../tone'), usage = require('../usage'), brain = require('../brain');
const hana = { characterKey: 'female', personality: 'Cheerful tsundere girl' };

test('the language of a message is read from its everyday words', () => {
  for (const t of ['pagi, baru bangun nih', 'menurut kamu kucing apa anjing?', 'meeting jam 3 cancel ga?', 'gw tidur dulu ya']) assert.equal(tone.language(t), 'id', t);
  for (const t of ['should I text my ex?', 'ugh my code finally works', 'good night', "you're kinda cute"]) assert.equal(tone.language(t), 'en', t);
  for (const t of ['ok', 'wkwk', '', undefined]) assert.equal(tone.language(t), null, String(t));
});

test('she gets examples and a reminder in the language of the message only', () => {
  const en = tone.block(hana, 'tell me a dumb joke').join('\n'), id = tone.block(hana, 'hibur dong').join('\n');
  assert.match(en, /answer|casual English/); assert.doesNotMatch(en, /Kamu tuh ya/);
  assert.match(id, /Kamu tuh ya/); assert.doesNotMatch(id, /Twenty questions/);
  assert.notEqual(tone.block({ ...hana, characterKey: 'male' }, 'hibur dong').join(), tone.block(hana, 'hibur dong').join());
});

test('every example starts with a real emotion tag, and a personality of the user\'s own gets none of it', () => {
  for (const list of Object.values(tone.EXAMPLES)) for (const [, a] of list) assert.notEqual(a.replace(/^\[(happy|annoyed|shy|sad|surprised|thinking|neutral)\] /, ''), a);
  assert.deepEqual(tone.block({ characterKey: 'female', personality: 'A calm librarian' }, 'hai'), []);
});

test('a tag of the model\'s own making is not shown', () => {
  assert.deepEqual(brain.parse('[hmm~] Oke deh.'), { emotion: 'neutral', text: 'Oke deh.' });
  assert.deepEqual(brain.parse('[shy] Ih.'), { emotion: 'shy', text: 'Ih.' });
});

test('chat goes out without thinking; a model that must think is asked once more and remembered; tools are left alone', async () => {
  usage.init({ userDir: fs.mkdtempSync(path.join(os.tmpdir(), 'dp-voice-')), getConfig: () => ({ ai: { chatModel: 'a/chat' } }) });
  const real = globalThis.fetch, sent = []; let strict = false;
  globalThis.fetch = async (_u, o) => {
    const b = JSON.parse(o.body); sent.push(b);
    if (strict && b.reasoning?.enabled === false) return new Response('{"error":{"message":"Reasoning is mandatory for this endpoint"}}', { status: 400 });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'x' } }], usage: { cost: 0 } }));
  };
  try {
    await usage.complete('chat', { model: 'a/chat', messages: [], max_tokens: 220 }, { key: 'k' });
    await usage.complete('tools', { model: 'a/chat', messages: [], tools: [{}] }, { key: 'k' });
    await usage.complete('tools', { model: 'b/tool', messages: [] }, { key: 'k' });
    assert.deepEqual(sent.map((b) => b.reasoning), [{ enabled: false }, undefined, undefined]);
    assert.ok(sent.every((b) => b.provider?.data_collection === 'deny')); // nobody who trains on her chats
    strict = true; sent.length = 0;
    await usage.complete('chat', { model: 'a/chat', messages: [], max_tokens: 220 }, { key: 'k' });
    await usage.complete('chat', { model: 'a/chat', messages: [], max_tokens: 220 }, { key: 'k' });
    assert.deepEqual(sent.map((b) => b.reasoning), [{ enabled: false }, { effort: 'minimal' }, { effort: 'minimal' }]);
    assert.ok(sent[1].max_tokens > 1000);
  } finally { globalThis.fetch = real; }
});

test('credit: money tied up in another call is waited for, an empty account is said out loud', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-credit-')), real = globalThis.fetch, sent = [], key = process.env.OPENROUTER_API_KEY;
  usage.init({ userDir: dir, getConfig: () => ({ ai: { chatModel: 'a/chat', toolModel: 'b/tool' } }) });
  let busy = 1;
  globalThis.fetch = async (_u, o) => {
    sent.push(JSON.parse(o.body));
    if (busy-- > 0) return new Response('{"error":{"message":"Credit is reserved by requests in flight"}}', { status: 402 });
    return new Response(JSON.stringify({ choices: [{ message: { content: 'x' } }], usage: { cost: 0 } }));
  };
  try {
    await usage.complete('tools', { model: 'b/tool', messages: [], max_tokens: 2000 }, { key: 'k' });
    assert.equal(sent.length, 2); assert.ok(sent[1].max_tokens <= 800); assert.equal(usage.outOfCredit(), false);
    globalThis.fetch = async () => new Response('{"error":{"message":"Insufficient credits"}}', { status: 402 });
    await assert.rejects(usage.complete('tools', { model: 'b/tool', messages: [], max_tokens: 2000 }, { key: 'k' }));
    assert.equal(usage.outOfCredit(), true);
    process.env.OPENROUTER_API_KEY = 'k';
    brain.init({ name: 'Hana', characterKey: 'female', personality: 'Cheerful tsundere girl', ai: { chatModel: 'a/chat', toolModel: 'b/tool' }, characters: {} }, dir);
    const r = await brain.chat('besok gw ada apa aja di kalender?', {});
    assert.match(r.text, /kredit|saldo|credit/i, r.text);
  } finally { globalThis.fetch = real; if (key === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = key; }
});
