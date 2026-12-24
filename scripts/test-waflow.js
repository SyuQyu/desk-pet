// waflow.js: a WhatsApp reply never answers an older state of the chat, and what goes out unseen is read twice.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const held = require('../held'), { create, secondLook } = require('../waflow');
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

function rig(over = {}) {
  held._reset(); held.init(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-wf-'))); held.start();
  const r = { chat: [], dms: [], asks: [], sent: [], settled: [], lessons: [], drafts: 0, clock: 1000, auto: false, check: { ok: true } };
  const say = (text, fromMe = false) => { r.chat.push({ text, fromMe, at: r.clock += 1000 }); };
  r.host = {
    log() {}, recent: async (_id, n) => r.chat.slice(-n), dm: async (t) => { r.dms.push(t); },
    makeDraft: async () => { r.drafts++; const seen = r.chat.at(-1).at, n = r.drafts; await r.during?.(n); return r.skip?.(n) ? null : { text: `draf ${n}`, unsure: !!r.unsure, seen }; },
    sendDraft: async (_id, t) => { r.sent.push(t); say(t, true); },
    askDraft: (text, draft, item) => { let done; const p = new Promise((x) => { done = x; }); const a = { text, draft, item, press: (v) => done(v), why: null }; p.cancel = (why) => { a.why = why; done(null); }; p.editing = () => a.editing || 0; r.asks.push(a); return p; },
    settle: (it, why) => r.settled.push([it.args.draft, why]), check: async () => { await r.checking?.(); if (r.check instanceof Error) throw r.check; return r.check; },
    learn: (x) => { r.lessons.push(x); return true; }, sensitive: (t) => /transfer/.test(t), isAuto: () => r.auto, budget: () => true, show: (_p, s) => `"${s}"`, learnMs: 5, ...over,
  };
  r.flow = create(r.host); r.say = say;
  r.incoming = async (...texts) => { for (const t of texts) { say(t); r.flow.arrived('c'); } return r.flow.handle('c', { name: 'Budi', texts, wait: [], saved: true, v: r.flow.version('c') }); };
  return r;
}

test('asked, approved, sent; nothing stays waiting', async () => {
  const r = rig();
  assert.equal(await r.incoming('jadi gak?'), 'asked');
  assert.match(r.asks[0].text, /WA dari Budi: "jadi gak\?"/); assert.equal(held.open().length, 1);
  r.asks[0].press({ text: 'draf 1', edited: false }); await tick();
  assert.deepEqual(r.sent, ['draf 1']); assert.equal(held.open().length, 0);
});
test('a newer message takes the open draft back at once, also when that message needs no reply itself', async () => {
  const r = rig(); r.skip = (n) => n === 2;
  await r.incoming('jam berapa?');
  assert.equal(await r.incoming('eh gak jadi deh'), 'nothing to answer');
  assert.match(r.asks[0].why, /nulis lagi/); assert.equal(held.open().length, 0); assert.equal(r.asks.length, 1);
  assert.match(r.dms.at(-1), /aku tarik/); assert.deepEqual(r.sent, []);
});
test('they write while the draft is being written: it is dropped, the next one covers both', async () => {
  const r = rig(); r.during = async (n) => { if (n === 1) { r.say('sama bawa charger ya'); r.flow.arrived('c'); } };
  assert.equal(await r.incoming('besok ikut?'), 'wrote again'); assert.deepEqual([r.asks.length, r.dms.length], [0, 0]);
  assert.equal(await r.flow.handle('c', { name: 'Budi', texts: ['sama bawa charger ya'], wait: [], saved: true, v: r.flow.version('c') }), 'asked');
  assert.equal(r.asks.length, 1); assert.match(r.asks[0].text, /besok ikut\? \/ sama bawa charger ya/);
});
test('someone who never stops writing is asked about in the end', async () => {
  const r = rig(), outs = []; r.auto = true; r.say('t'); r.during = async () => { r.say('lagi'); r.flow.arrived('c'); };
  for (let i = 0; i < 4; i++) outs.push(await r.flow.handle('c', { name: 'Budi', texts: [`t${i}`], wait: [], saved: true, v: r.flow.version('c') }));
  assert.deepEqual(outs, ['wrote again', 'wrote again', 'wrote again', 'asked']); assert.deepEqual(r.sent, []); assert.match(r.asks[0].text, /t0 \/ t1 \/ t2 \/ t3/);
});
test('a message that slipped in unseen: approved, but asked again with what is new', async () => {
  const r = rig();
  await r.incoming('jadi gak?'); r.say('udah gw batalin ya'); // no event for it
  r.asks[0].press({ text: 'jadi dong', edited: true }); await tick();
  assert.deepEqual(r.sent, []); assert.match(r.asks[1].text, /Belum aku kirim[\s\S]*udah gw batalin ya/); assert.equal(r.asks[1].draft, 'jadi dong');
  r.asks[1].press({ text: 'jadi dong', edited: false }); await tick(); assert.deepEqual(r.sent, ['jadi dong']);
});
test('auto-reply: sent only after the second reader agrees, otherwise the user is asked', async () => {
  let r = rig(); r.auto = true;
  assert.equal(await r.incoming('wkwk'), 'sent'); assert.match(r.dms[0], /Aku udah bales/);
  for (const c of [{ ok: false, why: 'janji ketemu' }, new Error('timeout')]) {
    r = rig(); r.auto = true; r.check = c;
    assert.equal(await r.incoming('ketemu yuk'), 'asked'); assert.deepEqual(r.sent, []); assert.match(r.asks[0].text, /Gak aku kirim sendiri/);
  }
  r = rig(); r.auto = true; r.unsure = true; assert.equal(await r.incoming('dimana?'), 'asked');
  r = rig(); r.auto = true; assert.equal(await r.incoming('transfer dong'), 'asked');
  r = rig(); r.auto = true; r.checking = async () => { r.say('ralat'); }; // came in while the second reader was reading
  assert.equal(await r.incoming('jam 7 ya'), 'asked'); assert.deepEqual(r.sent, []);
  r = rig(); r.auto = true; r.checking = async () => { r.say('ok', true); }; // the user answered themselves
  assert.equal(await r.incoming('jam 7 ya'), 'answered already'); assert.deepEqual(r.sent, []);
});
test('the user answers on their phone: question taken back, their words are the lesson', async () => {
  const r = rig();
  await r.incoming('jadi gak?'); r.flow.mine({ chatId: 'c', text: 'gas' }); r.flow.mine({ chatId: 'c', text: 'jam 7' }); await tick(20);
  assert.match(r.asks[0].why, /bales sendiri/); assert.equal(held.open().length, 0);
  assert.deepEqual([r.lessons[0].draft, r.lessons[0].wrote], ['draf 1', 'gas / jam 7']); assert.equal(r.lessons.length, 1);
});
test('after a restart: the draft is still there, can be sent, and is still taken back', async () => {
  const r = rig(); await r.incoming('jadi gak?');
  let flow = create(r.host); // nothing in memory
  assert.equal(await flow.late(held.take(held.open()[0].id)), 'sent'); assert.deepEqual(r.sent, ['draf 1']);
  await r.incoming('trus?'); flow = create(r.host); flow.arrived('c');
  assert.match(r.settled[0][1], /nulis lagi/); assert.equal(held.open().length, 0);
});
test('while the user types their own answer nothing is taken away from under them', async () => {
  const r = rig(); await r.incoming('jadi gak?'); r.asks[0].editing = Date.now();
  assert.equal(await r.incoming('buruan'), 'the user is writing'); assert.equal(r.asks[0].why, null); assert.match(r.dms.at(-1), /nulis lagi: "buruan"/);
  r.asks[0].press({ text: 'jadi', edited: true }); await tick(); assert.deepEqual(r.sent, []); assert.match(r.asks[1].text, /buruan/);
});
test('the second reader: only a clear yes counts', async () => {
  const x = { name: 'B', conversation: [{ text: 'hai', fromMe: false }], draft: 'oi' };
  assert.equal((await secondLook(x, async () => '{"ok":true}')).ok, true);
  for (const raw of ['{"ok":"true"}', 'ok', '', '{"ok":false,"why":"x"}']) assert.equal((await secondLook(x, async () => raw)).ok, false, raw);
});
