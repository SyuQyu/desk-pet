// agent.js: to-dos, the half-hourly check (silent unless something new matters), the night run.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const at = (s) => Date.parse(`${s}:00+07:00`);
const NOON = at('2026-12-23T12:00');
function fresh({ answer = '{"say":null}', signals = [], config = {} } = {}) {
  for (const m of ['../agent', '../store', '../memory']) delete require.cache[require.resolve(m)];
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-agent-'));
  require('../memory').init({ dir, cfg: {}, call: null });
  const agent = require('../agent');
  agent.init(dir);
  const seen = { asked: [], said: [], acted: [] };
  const host = {
    log() {}, voice: () => 'You are Hana.', config: () => config, lastChat: () => 0,
    signals: async () => signals, think: async (m) => { seen.asked.push(m); return typeof answer === 'function' ? answer(m) : answer; },
    say: async (t, o) => seen.said.push([t, o]), act: async (t) => { seen.acted.push(t.text); },
  };
  agent.start(host);
  return { agent, seen, host, dir };
}

test('to-dos: add, list, no duplicates, done by words; times are Jakarta time', async () => {
  const { agent } = fresh();
  const todo = agent.tools.todo.run;
  assert.equal(agent.parseDue('2026-12-24 09:30'), at('2026-12-24T09:30'));
  assert.equal(agent.parseDue('besok'), null);
  assert.match(await todo({ action: 'add', text: 'bayar kos', due: '2099-01-05 09:00' }), /Added.*bayar kos.*due/);
  await todo({ action: 'add', text: 'Bayar kos' });
  assert.equal(agent._state().tasks.length, 1);
  assert.match(await todo({ action: 'add', text: 'cek harga tiket', who: 'me' }), /needs a time/);
  assert.match(await todo({ action: 'done', text: 'kos' }), /Checked off/);
  assert.match(await todo({ action: 'list' }), /empty/);
});

test('check: no signal means no AI call; quiet hours; a signal is only looked at once', async () => {
  const none = fresh();
  assert.equal(await none.agent.check(NOON), 'nothing new');
  assert.equal(none.seen.asked.length, 0);
  const one = fresh({ signals: [{ key: 'mail:1', text: 'Unread mail from X' }] });
  assert.equal(await one.agent.check(at('2026-12-23T23:30')), 'quiet hours');
  assert.equal(await one.agent.check(NOON), 'nothing worth saying');
  assert.equal(await one.agent.check(NOON + 1800000), 'nothing new');
  assert.equal(one.seen.asked.length, 1);
  assert.equal(one.seen.said.length, 0);
});

test('check: says it once, keeps the gap and the daily cap; WhatsApp news stays in Discord', async () => {
  const signals = [{ key: 'a', text: 'clash' }, { key: 'wa:1', text: 'Budi is waiting', dmOnly: true }];
  const r = fresh({ signals, answer: (m) => JSON.stringify({ say: 'Budi nungguin jawaban kamu.', keys: [['b', 'c', 'wa:1'].find((k) => m[1].content.split('New signals:')[1].includes(`[${k}]`))] }), config: { maxPerDay: 2 } });
  assert.equal(await r.agent.check(NOON), 'said something');
  assert.deepEqual(r.seen.said, [['Budi nungguin jawaban kamu.', { dmOnly: true }]]);
  signals.push({ key: 'b', text: 'x' });
  assert.equal(await r.agent.check(NOON + 600000), 'too soon');
  assert.equal(await r.agent.check(NOON + 3700000), 'said something');
  signals.push({ key: 'c', text: 'y' });
  assert.equal(await r.agent.check(NOON + 7500000), 'enough for today');
  await r.agent.tools.proactive.run({ action: 'off' });
  assert.equal(await r.agent.check(NOON + 86400000), 'off');
});

test('her own to-do runs once when it is due', async () => {
  const r = fresh();
  r.agent.addTask('cek harga tiket ke Bali', { who: 'me', due: NOON });
  await r.agent.tick(NOON - 60000);
  assert.deepEqual(r.seen.acted, []);
  await r.agent.tick(NOON + 1000); await r.agent.tick(NOON + 61000);
  assert.deepEqual(r.seen.acted, ['cek harga tiket ke Bali']);
});

test('night run: writes the profile, facts and to-dos, and they reach the prompt', async () => {
  const r = fresh({ answer: () => JSON.stringify({ profile: 'About\n- Pandu, web developer', facts: { add: [{ text: 'User works as a web developer', category: 'identity' }] }, todos: [{ text: 'kirim invoice', due: '2099-12-24 10:00' }], done: [] }) });
  r.agent.noteTurn('aku web developer, besok harus kirim invoice', { text: 'oke' }, 'pc');
  const day = Object.keys(r.agent._state().notes)[0];
  await r.agent.dream(day);
  const p = r.agent.promptBlock();
  assert.match(p, /web developer/); assert.match(p, /kirim invoice/);
  assert.equal(require('../memory').list().length, 1);
});

test('night run: an unusable answer changes nothing', async () => {
  const r = fresh({ answer: 'sorry' });
  r.agent.noteTurn('hai', { text: 'hai' }, 'pc');
  await assert.rejects(r.agent.dream(Object.keys(r.agent._state().notes)[0]));
  assert.equal(r.agent._state().profile.text, '');
});

test('on the PC alone the to-do list says it lives on the server', async () => {
  for (const m of ['../agent']) delete require.cache[require.resolve(m)];
  assert.match(await require('../agent').tools.todo.run({ action: 'list' }), /server/);
});

test('check: a message about none of the new signals is dropped', async () => {
  const r = fresh({ signals: [{ key: 'mail:1', text: 'Unread mail' }], answer: '{"say":"Jangan lupa laporan ya!","keys":[]}' });
  assert.equal(await r.agent.check(NOON), 'nothing worth saying');
  assert.equal(r.seen.said.length, 0);
});

test('web search: news feed items keep their date and source', () => {
  const { parseRss } = require('../browse');
  const x = parseRss('<rss><item><title><![CDATA[GTA 6 &amp; more - Kompas]]></title><link>https://news.google.com/a</link><pubDate>Mon, 21 Dec 2026 07:00:00 GMT</pubDate><source url="https://kompas.com">Kompas</source></item></rss>');
  assert.deepEqual(x, [{ title: 'GTA 6 & more - Kompas', url: 'https://news.google.com/a', snippet: 'News, 2026-12-21, Kompas' }]);
});
