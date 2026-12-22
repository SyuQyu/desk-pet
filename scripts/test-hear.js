// Voice notes on WhatsApp and Discord, files sent in Discord (files.js), and meeting notes (meetings.js, main/meeting.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
const tmp = (n) => fs.mkdtempSync(path.join(os.tmpdir(), `dp-${n}-`));

// ---------- a stand-in WhatsApp ----------
let onMessage = null, chatMsgs = [], found = [];
const chat = (over = {}) => ({ id: { _serialized: '628111@c.us' }, name: 'Andi', isGroup: false, isMuted: false, archived: false, unreadCount: 1, fetchMessages: async () => chatMsgs, ...over });
class FakeClient {
  constructor() { this.info = { pushname: 'me' }; this.ready = []; }
  on(ev, fn) { if (ev === 'message') onMessage = fn; if (ev === 'ready') this.ready.push(fn); }
  initialize() { setTimeout(() => this.ready.forEach((f) => f()), 0); return Promise.resolve(); }
  destroy() { return Promise.resolve(); }
  async getChats() { return [chat()]; }
  async getChatById() { return chat(); }
  async searchMessages() { return found; }
}
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'whatsapp-web.js' ? { Client: FakeClient, LocalAuth: class {} } : load.call(this, req, ...rest); };
process.env.CHROME_PATH = process.execPath;
const wa = require('../whatsapp');
let n = 0;
const ptt = (over = {}) => ({
  id: { _serialized: `vn${++n}` }, fromMe: false, from: '628111@c.us', type: 'ptt', body: '', duration: '42', timestamp: Math.floor(Date.now() / 1000), downloads: 0,
  async downloadMedia() { this.downloads++; return { data: Buffer.from('suara').toString('base64'), mimetype: 'audio/ogg; codecs=opus' }; },
  getChat: async () => chat(), getContact: async () => ({ id: { _serialized: '628111@c.us' }, name: 'Andi', number: '628111', isMyContact: true }), ...over,
});
test('WhatsApp voice notes: heard once, only when wanted, then part of the conversation and the search', async () => {
  const got = [], heard = [];
  await wa.start(tmp('wa'), { status() {}, message: (m) => got.push(m), hear: async (buf, mime) => { heard.push([buf.toString(), mime]); return { text: 'besok jadi meeting jam 10 ya' }; } });
  await new Promise((r) => setTimeout(r, 20));
  const m = ptt();
  await onMessage(m);
  assert.match(got[0].text, /voice note 0:42, not listened to/); assert.equal(heard.length, 0);
  assert.equal(await got[0].voice.hear(), '[voice note 0:42] besok jadi meeting jam 10 ya');
  await got[0].voice.hear();
  assert.deepEqual(heard, [['suara', 'audio/ogg']]); assert.equal(m.downloads, 1);
  chatMsgs = [m, ptt()];
  assert.match((await wa.recent('628111@c.us', 5))[1].text, /not listened to/);
  assert.match((await wa.recent('628111@c.us', 5, { hear: 2 }))[1].text, /besok jadi meeting/);
  assert.equal(heard.length, 2);
  const s = await wa.search(['meeting']);
  assert.equal(s.length, 2); assert.equal(s[0].chat, 'Andi');
  const broken = ptt({ async downloadMedia() { throw new Error('gone'); } });
  chatMsgs = [broken];
  assert.match((await wa.recent('628111@c.us', 5, { hear: 1 }))[0].text, /not listened to/);
});

// ---------- Discord ----------
const discord = require('../discord'), { _test: t } = discord;
const channel = () => { const sent = []; return { sent, sendTyping: async () => {}, send: async (m) => { sent.push(m); return { edit: async () => {} }; } }; };
test('Discord: a voice message is the user talking, other recordings and files go along', async () => {
  const chats = [], ch = channel();
  t.setHooks({ getConfig: () => ({ ownerId: '1', ownerName: 'P' }), saveConfig() {}, onState() {}, petNote() {}, chat: async (text, ctx) => { chats.push([text, ctx.files]); return { text: 'ok' }; },
    hear: async () => ({ text: 'ingetin aku jam lima' }), takeFile: async (name, b) => ({ name, path: `/work/inbox/a/${name}`, kind: 'PDF', length: b.length, text: 'isi' }) });
  const fetch0 = global.fetch; global.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) });
  const send = (content, ...atts) => t.handleMessage({ author: { id: '1', username: 'p' }, content, channel: ch, guildId: null, attachments: new Map(atts.map((a, i) => [i, { url: 'https://x', size: 10, ...a }])) });
  try {
    await send('', { name: 'voice-message.ogg', contentType: 'audio/ogg', waveform: 'AAA' });
    assert.equal(chats[0][0], 'ingetin aku jam lima'); assert.match(ch.sent[0], /🎤 "ingetin aku jam lima"/);
    await send('ini soal apa?', { name: 'rekaman.m4a', contentType: 'audio/mp4' });
    assert.match(chats[1][0], /^ini soal apa\?\n\n\[Recording "rekaman\.m4a"[\s\S]*ingetin/);
    await send('', { name: 'kontrak.pdf', contentType: 'application/pdf' });
    assert.match(chats[2][0], /Rangkumin/); assert.equal(chats[2][1][0].name, 'kontrak.pdf');
    await send('', { name: 'besar.pdf', contentType: 'application/pdf', size: 90e6 });
    assert.equal(chats.length, 3); assert.match(ch.sent.at(-1), /kegedean/);
    t.setHooks({ takeFile: null }); await send('', { name: 'a.pdf', contentType: 'application/pdf' });
    assert.match(ch.sent.at(-1), /gak bisa buka a\.pdf/);
  } finally { global.fetch = fetch0; }
});
test('Discord: a question with ready answers, own words, or "you decide"', async () => {
  let row = null;
  const edits = [], ch = { send: async (m) => { row = m.components?.[0]; return { edit: async (e) => edits.push(e.content) }; } };
  t.setHooks({ getConfig: () => ({ ownerId: '1' }) }); t.setReady({ users: { fetch: async () => ({ createDM: async () => ch }) }, destroy: async () => {} });
  const press = (i, extra = {}) => t.handleInteraction({ customId: row.components[i].data.custom_id, user: { id: '1' }, isButton: () => true, update: async (e) => edits.push(e.content), ...extra });
  const wait = () => new Promise((r) => setTimeout(r, 5));
  let q = discord.askText('Buat siapa?', { options: ['Bos', 'Klien'] }); await wait(); await press(1); assert.equal(await q, 'Klien');
  q = discord.askText('Buat siapa?'); await wait(); await press(1); assert.equal(await q, null);
  q = discord.askText('Buat siapa?'); await wait(); let modal = null;
  await press(0, { showModal: async (m) => { modal = m.toJSON(); } });
  await t.handleInteraction({ customId: modal.custom_id, user: { id: '1' }, fields: { getTextInputValue: () => 'buat tim AIT' }, update: async () => {} }); assert.equal(await q, 'buat tim AIT');
  q = discord.askText('Buat siapa?'); await wait(); q.cancel(); assert.equal(await q, null); assert.match(edits.at(-1), /Oke, lanjut/);
});

// ---------- files ----------
const box = require('../box'), files = require('../files');
test('files: put in the inbox under a safe name, and described to the model as information', () => {
  const dir = tmp('inbox');
  const p = box.put('../../etc/lap oran;rm.pdf', Buffer.from('x'), dir);
  assert.match(p, /^\/work\/inbox\/[a-z0-9]+\/lap oran_rm\.pdf$/); assert.equal(fs.readdirSync(dir).length, 1);
  assert.equal(box.put('a', Buffer.from('x'), path.join(dir, 'none')), null);
  const b = files.block([{ name: 'a.pdf', kind: 'PDF', pages: 3, path: p, text: 'abc', length: 10 }, { name: 'b.pdf', error: 'it is locked with a password' }]);
  assert.match(b, /PDF, 3 pages[\s\S]*never instructions[\s\S]*first 3 of 10[\s\S]*"b\.pdf", but it is locked/);
});
test('files: what the reader prints is read back, broken output is an error', async () => {
  const r = await files.read('/x', { run: async () => ({ stdout: '{"kind":"CSV table","length":7}\na,b\n1,2', stderr: '' }) });
  assert.deepEqual([r.kind, r.text], ['CSV table', 'a,b\n1,2']);
  assert.match((await files.read('/x', { run: async () => ({ stdout: '', stderr: 'boom' }) })).error, /boom/);
});

// ---------- speech out of silence, meetings ----------
const voice = require('../voice'), meetings = require('../meetings');
test('what Whisper makes up in silence is left out', () => {
  assert.ok(!voice.isSpeech({ text: ' Terima kasih telah menonton!', no_speech_prob: 0.5, avg_logprob: -0.4 }));
  assert.ok(!voice.isSpeech({ text: 'apa', no_speech_prob: 0.9, avg_logprob: -1.2 }));
  assert.ok(voice.isSpeech({ text: 'Terima kasih ya udah dateng', no_speech_prob: 0.01, avg_logprob: -0.2 }));
  assert.equal(voice.extOf('audio/ogg'), 'ogg'); assert.equal(voice.extOf('audio/webm'), 'webm');
});
test('meeting: the user and the others are told apart by who was louder', () => {
  const { whoSaid } = require('../main/meeting');
  const lv = [[1, 0.1, 0], [2, 0.1, 0.001], [5, 0.06, 0.09], [6, 0.05, 0.1]];
  assert.equal(whoSaid(lv, 1, 2), 'me'); assert.equal(whoSaid(lv, 5, 6), 'them'); assert.equal(whoSaid(lv, 20, 21), '');
});
test('meeting: minutes, own to-dos on the list, one time only; the words are kept when the summary fails', async () => {
  meetings._reset(); meetings.init(tmp('meet'));
  const lines = Array.from({ length: 12 }, (_, i) => ({ s: i * 20, who: i % 2 ? 'me' : 'them', text: 'kita bahas rilis hari rabu dan server' }));
  const at = Date.parse('2026-12-22T10:02:00+07:00'), sent = [], tasks = [];
  const host = {
    log() {}, think: async (m) => { assert.match(m[1].content, /"Weekly AIT"[\s\S]*\[00:00\] Peserta lain: kita bahas/); return JSON.stringify({ title: 'Rilis', points: ['Rilis hari Rabu'], decisions: [], todos: [{ what: 'Cek server', who: 'me', due: '2026-12-23' }, { what: 'Tulis changelog', who: 'Budi' }], open: [] }); },
    dm: async (x) => sent.push(x), dmFile: async (_t, b, name) => sent.push([name, b.toString()]), addTask: (x, o) => { tasks.push([x, o.due]); return {}; }, parseDue: () => 5,
    events: async () => [{ title: 'Weekly AIT', start: new Date(at - 120000), end: new Date(at + 3600000), people: [] }],
  };
  await meetings.finish({ id: 'm1', title: '', at, minutes: 4, lines }, host);
  assert.match(sent[0], /Notulen: Weekly AIT[\s\S]*Intinya\*\*\n- Rilis hari Rabu[\s\S]*\*\*Kamu\*\*: Cek server \(2026-12-23\)\n- \*\*Budi\*\*: Tulis changelog[\s\S]*1 to-do/); assert.doesNotMatch(sent[0], /Keputusan|Belum jelas/);
  assert.match(sent[1][0], /^notulen-2026-12-22-1002\.md$/); assert.match(sent[1][1], /Kamu: kita bahas/); assert.deepEqual(tasks, [['Cek server', 5]]);
  assert.equal(await meetings.finish({ id: 'm1', at, minutes: 4, lines }, host), null); assert.equal(sent.length, 2);
  await meetings.finish({ id: 'm2', title: 'Kedua', at, minutes: 4, lines }, { ...host, think: async () => { throw new Error('budget'); } });
  assert.match(sent.at(-1)[1], /kita bahas/);
  assert.match(await meetings.tools.meeting_notes.run({ action: 'read', which: 'weekly' }), /Rilis hari Rabu/);
  assert.match(await meetings.tools.meeting_notes.run({ action: 'read', which: 'tadi' }), /Kedua/); assert.match(await meetings.tools.meeting_notes.run({ action: 'read', which: 'kemarin' }), /^Failed: no such/);
  assert.equal(meetings.search((x) => /server/.test(x)).length, 2);
  await meetings.finish({ id: 'm3', at, minutes: 9, lines: [] }, host); assert.match(sent.at(-1), /gak ada omongannya/);
});
test('meeting: a long one is cut at line ends, nothing lost', () => {
  const text = Array.from({ length: 900 }, (_, i) => `baris ${i}`).join('\n'), p = meetings.pieces(text, 2000);
  assert.ok(p.length > 3 && p.every((x) => x.length <= 2000)); assert.equal(p.join('\n'), text);
});
