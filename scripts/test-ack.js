// ack.js: a short line first when the reply takes a while; quiet when it doesn't.
const test = require('node:test');
const assert = require('node:assert');
const ack = require('../ack');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const times = { action: 30, chat: 60, still: 120, long: 5000 };

test('the line fits the request and its language, and never claims anything is done', () => {
  assert.match(ack.lineFor('besok aku ada meeting apa, terus ada email penting ga?'), /jadwal sama email kamu/);
  assert.match(ack.lineFor('what meetings do i have, and is there any mail in my inbox'), /your calendar and mail/);
  assert.match(ack.lineFor('kapan rilis gta 6'), /cari|cek di internet/i);
  assert.doesNotMatch(ack.lineFor('ingetin aku meeting besok jam 3'), /cek|liat|buka/);
  assert.match(ack.lineFor('menurut kamu enakan remote atau ngantor?', { action: false }), /pikirin|mikir/);
  assert.match(ack.lineFor('gimana kabarnya', { tool: 'gmail_unread_summary' }), /email/);
  const { claimsDone, claimsAction } = require('../brain');
  for (const t of ['cek email', 'balesin chat budi', 'buka chrome', 'cariin berita ai', 'check my mail please', 'hai']) {
    for (let i = 0; i < 12; i++) { const l = ack.lineFor(t, { action: i % 2 === 0 }); assert.ok(!claimsDone(l) && !claimsAction(l), l); }
  }
});

test('a quick reply gets no line; a slow one gets a line, then "still on it"', async () => {
  const said = [];
  const fast = ack.start({ text: 'cek email', action: true, say: (t) => said.push(t), times });
  await wait(10); fast.stop(); await wait(50);
  assert.equal(said.length, 0);
  const slow = ack.start({ text: 'cek email', action: true, say: (t) => said.push(t), times });
  await wait(200); slow.stop();
  assert.equal(said.length, 2);
});

test('nothing is said while she waits for a Yes or No', async () => {
  const said = [];
  const a = ack.start({ text: 'tutup chrome', action: true, say: (t) => said.push(t), times });
  await a.hold(() => wait(150)); a.stop();
  assert.equal(said.length, 0);
});

test('a send that fails does not break the turn', async () => {
  const a = ack.start({ text: 'cek email', action: true, say: async () => { throw new Error('offline'); }, times });
  await wait(60); a.stop();
});
