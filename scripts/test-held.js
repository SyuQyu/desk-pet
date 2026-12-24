// held.js with discord.js and actions.execute: a question nobody answered stays open for a day and counts once.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const held = require('../held'), discord = require('../discord'), actions = require('../actions'), commands = require('../commands');
const { _test: t } = discord;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dp-held-'));
const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));
let ran, question, stamp, ch, lates;
actions.TOOLS.whatsapp_send = { confirm: () => question, mark: () => stamp, run: async (a) => { ran.push(a.message); return `Sent to ${a.to}.`; } };

function fresh() {
  held._reset(); held.init(tmp()); held.start(); commands.init(tmp());
  ran = []; question = 'Kirim WA ke Budi: "halo"?'; stamp = null; lates = [];
  const sent = []; ch = { sent, sendTyping: async () => {}, send: async (m) => { const msg = { id: `m${sent.length}`, payload: m, edits: [], edit: async (e) => msg.edits.push(e) }; sent.push(msg); return msg; } };
  t.setHooks({ getConfig: () => ({ enabled: true, ownerId: '1' }), lateItem: (id) => held.get(id), late: async (id, a) => { const it = held.take(id); if (it) lates.push([it, a]); }, asked: (id, msg) => held.set(id, { msg }) });
  t.setReady({ users: { fetch: async () => ({ createDM: async () => ch, send: async (m) => ch.send(m) }) } });
}
const ctx = (ms = 20, more = {}) => ({ via: 'x', hold: (x) => held.make(x), confirm: (q, _ms, item) => t.ask(ch, q, ms, item), ...more });
const buttons = (i = -1) => ch.sent.at(i).payload.components[0].components.map((b) => b.data.custom_id);
const press = (id, more = {}) => { const e = []; return t.handleInteraction({ isButton: () => true, customId: id, user: { id: '1' }, message: { content: ch.sent.at(-1)?.payload.content || '' }, update: async (x) => e.push(x), ...more }).then(() => e); };
const send = (c) => actions.execute('whatsapp_send', { to: 'Budi', message: 'halo' }, c);

test('answered in time: runs once, nothing left waiting', async () => {
  fresh(); const p = send(ctx(2000)); await wait(); await press(buttons()[0]);
  assert.equal(await p, 'Sent to Budi.'); assert.deepEqual(ran, ['halo']); assert.equal(held.open().length, 0);
});
test('No in time: not done, not waiting', async () => {
  fresh(); const p = send(ctx(2000)); await wait(); await press(buttons()[1]);
  assert.match(await p, /said no/); assert.deepEqual(ran, []); assert.equal(held.open().length, 0);
});
test('no answer: said as "not yet", the button works later and only once', async () => {
  fresh(); assert.match(await send(ctx()), /Not done yet[\s\S]*until/);
  assert.deepEqual(ran, []); assert.equal(held.open().length, 1); assert.equal(held.open()[0].msg, 'm0');
  assert.match(ch.sent[0].payload.content, /tombolnya bisa dipencet sampai/); assert.equal(ch.sent[0].edits.length, 0);
  const [yes] = buttons(); const e = await press(yes); await press(yes);
  assert.match(e[0].content, /→ \*\*Yes\*\*/); assert.deepEqual(e[0].components, []); assert.equal(lates.length, 1); assert.equal(lates[0][1], true);
  assert.match((await press(yes))[0].content, /gak berlaku/);
});
test('a stranger can not press it, and it runs out after a day', async () => {
  fresh(); await send(ctx()); await press(buttons()[0], { user: { id: '9' } }); assert.equal(lates.length, 0);
  assert.equal(held.open(Date.now() + 25 * 3600000).length, 0); assert.equal(held.open(Date.now() + 23 * 3600000).length, 1);
});
test('a late Yes counts for exactly that question', async () => {
  fresh(); stamp = 'v1'; await send(ctx()); const it = held.take(held.open()[0].id); assert.equal(it.mark, 'v1');
  let asked = 0; const late = () => ({ approved: { tool: it.tool, q: it.q, mark: it.mark }, confirm: async () => { asked++; return false; } });
  await send(late()); assert.equal(asked, 0); assert.equal(ran.length, 1);
  question = 'Kirim WA ke Budi: "beda"?'; assert.match(await send(late()), /said no/); assert.equal(asked, 1);
  question = it.q; stamp = 'v2'; await send(late()); assert.equal(asked, 2); assert.equal(ran.length, 1);
  stamp = 'v1'; const c = late(); await send(c); await send(c); assert.equal(asked, 3); // used up after one action
});
test('things that mean something else tomorrow do not wait; without a server nothing does', async () => {
  fresh(); for (const n of ['lock_pc', 'power', 'close_app', 'run_code', 'whatsapp_delete', 'whatsapp_delete_chat']) assert.equal(held.make({ tool: n, args: {}, q: 'x' }), null, n);
  held._reset(); held.init(tmp()); assert.equal(held.make({ tool: 'email_send', args: {}, q: 'x' }), null);
  assert.match(await actions.execute('whatsapp_send', { to: 'B', message: 'x' }, ctx()), /said no/);
});
test('list, drop and do by words; asking for it in the chat still needs a Yes', async () => {
  fresh(); await send(ctx()); held.make({ tool: 'email_send', args: { id: 'd1' }, q: 'Kirim email ini?\nKe: a@b.co' });
  const run = (a, c = {}) => actions.execute('held_actions', a, { confirm: async () => true, ...c });
  assert.match(await run({ action: 'list' }), /Budi[\s\S]*email/);
  assert.match(await run({ action: 'drop' }), /Failed: not clear/); assert.match(await run({ action: 'drop', which: 'email' }), /^Dropped/);
  let asked = null; const got = [];
  assert.match(await run({ action: 'do', which: 'Budi' }, { confirm: async (q) => { asked = q; return false; } }), /said no/); assert.match(asked, /Budi/);
  assert.equal(await run({ action: 'do', which: 'Budi' }, { runHeld: async (it) => { got.push(it.tool); return 'Sent.'; } }), 'Sent.');
  assert.deepEqual(got, ['whatsapp_send']); assert.equal(held.open().length, 0);
  assert.ok(!commands.trusted('held_actions'));
});
test('a draft after a restart: the box has the draft in it, what the user wrote arrives', async () => {
  fresh(); const it = held.make({ tool: held.DRAFT, args: { chatId: 'c', name: 'Budi', draft: 'oke / gas' }, q: 'Bales WA Budi' });
  let modal; await press(`pet:${it.id}:edit`, { showModal: async (m) => { modal = m.toJSON(); } });
  assert.equal(modal.components[0].components[0].value, 'oke\ngas');
  await press(modal.custom_id, { isButton: () => false, fields: { getTextInputValue: () => 'gas\nntar' } });
  assert.equal(lates[0][1], 'gas / ntar');
});
test('a draft taken back before it was sent never shows up; its reason is shown when it was', async () => {
  fresh(); let p = discord.askDraft('Bales?', 'oke', 5000); p.cancel('x'); assert.equal(await p, null); assert.equal(ch.sent.length, 0);
  p = discord.askDraft('Bales?', 'oke', 5000); await wait(); p.cancel('Dia nulis lagi.'); assert.equal(await p, null); assert.match(ch.sent[0].edits[0].content, /Dia nulis lagi/);
});
test('the words', () => {
  for (const x of ['apa aja yang nunggu aku?', 'ada yang belum aku jawab?', 'yang email tadi jadi kirim aja']) assert.ok(held.sounds(x), x);
  for (const x of ['aku lagi nunggu ojek', 'halo hana', 'tadi aku makan']) assert.ok(!held.sounds(x), x);
});
