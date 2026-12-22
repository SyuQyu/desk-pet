// discord.js without a network: pairing, strangers ignored, owner routed to chat, Discord-side confirm
// buttons, PC-control / screen-look switches, away DMs. Run by `npm test` (node --test).
const test = require('node:test');
const assert = require('node:assert');
const discord = require('../discord');
const actions = require('../actions');
const { _test: t } = discord;

let conf, chats, notes;
function channel() {
  const sent = [];
  return {
    sent,
    sendTyping: async () => {},
    send: async (m) => {
      const msg = { payload: m, edits: [], edit: async (e) => { msg.edits.push(e); } };
      sent.push(msg);
      return msg;
    },
  };
}
const dmFrom = (id, content, ch = channel()) => ({ author: { id, username: `user${id}`, globalName: id === '1' ? 'Pandu' : 'Stranger' }, content, channel: ch, guildId: null });

function reset(extra = {}) {
  conf = { enabled: true, ownerId: null, ownerName: null, ...extra };
  chats = []; notes = [];
  t.setHooks({
    getConfig: () => conf,
    saveConfig: (p) => { conf = { ...conf, ...p }; },
    onState() {},
    chat: async (text, ctx) => { chats.push({ text, ctx }); return { emotion: 'happy', text: `echo ${text}` }; },
    petNote: (n) => notes.push(n),
    petRemind() {},
    idleSeconds: () => 0,
  });
}

test('pairing: wrong code and chatter are ignored, the right code pairs, then strangers get nothing', async () => {
  reset();
  const code = discord.getState().pairCode;
  assert.match(code, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
  const ch = channel();
  await t.handleMessage(dmFrom('9', 'hi there', ch));
  await t.handleMessage(dmFrom('9', 'ZZZ-ZZZ', ch));
  assert.equal(ch.sent.length, 0, 'no reply to anyone before pairing');
  assert.equal(conf.ownerId, null);
  await t.handleMessage(dmFrom('1', code.toLowerCase().replace('-', ' '), ch));
  assert.equal(conf.ownerId, '1');
  assert.equal(conf.ownerName, 'Pandu');
  assert.equal(ch.sent.length, 1, 'a hello after pairing');
  assert.equal(discord.getState().pairCode, null);

  const other = channel();
  await t.handleMessage(dmFrom('9', 'halo hana', other));
  await t.handleMessage(dmFrom('9', code, other));
  assert.equal(other.sent.length, 0, 'strangers get silence');
  assert.equal(chats.length, 0);
});

test('five wrong codes burn the pairing code', async () => {
  reset();
  const code = discord.getState().pairCode;
  for (let i = 0; i < 5; i++) await t.handleMessage(dmFrom('9', 'AAA-AAA'));
  await t.handleMessage(dmFrom('1', code));
  assert.equal(conf.ownerId, null);
  assert.notEqual(discord.getState().pairCode, code, 'a fresh code is made');
});

test('server messages and bots are ignored', async () => {
  reset({ ownerId: '1', ownerName: 'Pandu' });
  const ch = channel();
  await t.handleMessage({ ...dmFrom('1', 'hi', ch), guildId: '123' });
  await t.handleMessage({ ...dmFrom('1', 'hi', ch), author: { id: '1', bot: true } });
  assert.equal(chats.length, 0);
});

test('owner messages go to chat with a Discord ctx and come back as a DM', async () => {
  reset({ ownerId: '1', ownerName: 'Pandu' });
  const ch = channel();
  await t.handleMessage(dmFrom('1', 'ingetin aku 2 menit lagi minum', ch));
  assert.equal(chats.length, 1);
  assert.equal(chats[0].ctx.remote, 'discord');
  assert.deepEqual(notes, ['Pandu']);
  assert.equal(ch.sent.at(-1).payload, '😊 echo ingetin aku 2 menit lagi minum');
});

test('PC control and screen look switches block tools in actions.execute', async () => {
  reset({ ownerId: '1', allowPc: false, allowLook: false });
  const ch = channel();
  await t.handleMessage(dmFrom('1', 'x', ch));
  const ctx = chats[0].ctx;
  assert.match(await actions.execute('lock_pc', {}, ctx), /turned off/);
  assert.match(await actions.execute('look_at_screen', { question: 'q' }, ctx), /turned off/);
  assert.equal(ctx.blockTool('set_timer'), null);
  conf.allowPc = true;
  assert.equal(ctx.blockTool('lock_pc'), null);
  assert.match(ctx.blockTool('look_at_screen'), /turned off/, 'screen look stays off unless allowed');
});

test('confirm asks with buttons; the owner answers, others cannot; silence is a no', async () => {
  reset({ ownerId: '1' });
  const ch = channel();
  const p = t.ask(ch, 'Lock the PC now?', 5000);
  await new Promise((r) => setImmediate(r));
  const [yesBtn, noBtn] = ch.sent[0].payload.components[0].components.map((b) => b.data.custom_id);
  assert.match(yesBtn, /:yes$/); assert.match(noBtn, /:no$/);
  const updates = [];
  const click = (id, user) => ({ isButton: () => true, customId: id, user: { id: user }, update: async (e) => updates.push(e) });
  await t.handleInteraction(click(yesBtn, '9')); // stranger
  await t.handleInteraction(click(yesBtn, '1'));
  assert.equal(await p, true);
  assert.equal(updates.length, 1);
  assert.match(updates[0].content, /Yes/);

  const ch2 = channel();
  const q = await t.ask(ch2, 'Shut down?', 30);
  assert.equal(q, false, 'no answer = no');
  assert.match(ch2.sent[0].edits[0].content, /No answer/);
});

test('a WhatsApp draft: send, change it in a text box, or take the question back', async () => {
  reset({ ownerId: '1' });
  const ch = channel();
  t.setReady({ users: { fetch: async () => ({ createDM: async () => ch }) } });
  const wait = () => new Promise((r) => setTimeout(r, 5));
  const idOf = (what) => ch.sent.at(-1).payload.components[0].components.map((b) => b.data.custom_id).find((x) => x.endsWith(what));
  let modal = null;
  const click = (customId, extra = {}) => ({ isButton: () => true, customId, user: { id: '1' }, update: async () => {}, showModal: async (m) => { modal = m.toJSON(); }, ...extra });
  let p = discord.askDraft('Bales?', 'oke / gas', 5000); await wait();
  await t.handleInteraction(click(idOf(':yes')));
  assert.deepEqual(await p, { text: 'oke / gas', edited: false });
  p = discord.askDraft('Bales?', 'oke / gas', 5000); await wait();
  await t.handleInteraction(click(idOf(':edit')));
  assert.equal(modal.components[0].components[0].value, 'oke\ngas');
  await t.handleInteraction(click(modal.custom_id, { isButton: () => false, fields: { getTextInputValue: () => 'gas\nntar malem' } }));
  assert.deepEqual(await p, { text: 'gas / ntar malem', edited: true });
  p = discord.askDraft('Bales?', 'oke', 5000); await wait(); p.cancel();
  assert.equal(await p, null);
});

test('away DMs only when idle long enough, and long text is split', async () => {
  reset({ ownerId: '1', awayDm: true, awayMinutes: 10 });
  const sent = [];
  t.setReady({ users: { fetch: async () => ({ send: async (m) => sent.push(m) }) } });
  t.setHooks({ idleSeconds: () => 60 });
  assert.equal(discord.notifyAway('minum'), false);
  t.setHooks({ idleSeconds: () => 3600 });
  assert.equal(discord.notifyAway('minum'), true);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent, ['⏰ minum']);
  conf.awayDm = false;
  assert.equal(discord.notifyAway('x'), false);
  assert.ok(t.split('a '.repeat(3000)).every((p) => p.length <= 1900));
});

test('from Discord, the clipboard helper is blocked with screen look, and Spotify counts as PC control', async () => {
  reset({ ownerId: '1', allowPc: false, allowLook: false });
  await t.handleMessage(dmFrom('1', 'x'));
  const ctx = chats[0].ctx;
  assert.match(ctx.blockTool('spotify_play'), /turned off/);
  assert.equal(ctx.blockTool('spotify_now_playing'), null);
  assert.match(ctx.blockTool('look_at_screen'), /turned off/);
});

test('"hapus ss tadi" deletes her own messages; WhatsApp deletes are left to the AI', () => {
  const { deleteRequest } = require('../discord')._test;
  assert.deepStrictEqual(deleteRequest('hapus ss tadi'), { shots: true, n: 1 });
  assert.deepStrictEqual(deleteRequest('hapus 3 pesanmu'), { shots: false, n: 3 });
  assert.strictEqual(deleteRequest('hapus pesan terakhir aku ke Budi di WA'), null);
  assert.strictEqual(deleteRequest('halo hana'), null);
  for (const t of ['delete chat discord dengan kamu', 'hapus chat kita', 'bersihin dm ini', 'hapus semua pesanmu']) assert.strictEqual(deleteRequest(t)?.all, true, t);
  assert.strictEqual(deleteRequest('hapus obrolan sama Deyyy'), null); // a WhatsApp chat: the AI handles it
});
