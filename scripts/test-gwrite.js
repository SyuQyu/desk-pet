// gwrite.js: calendar changes and mail, against a pretend Google.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const google = require('../google'), gw = require('../gwrite'), actions = require('../actions'), commands = require('../commands');

function login(scope) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-gw-'));
  fs.mkdirSync(path.join(dir, 'data'));
  fs.writeFileSync(path.join(dir, 'data', 'google-token.json'), JSON.stringify({ access_token: 'x', refresh_token: 'y', expires_at: Date.now() + 3600000, scope }));
  google.init(dir); commands.init(dir);
}
const ALL = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/gmail.compose';
let sent = [], version = 'v1', events = [], from = ['Budi <budi@x.id>'];
globalThis.fetch = async (url, o = {}) => {
  const u = String(url), body = o.body ? JSON.parse(o.body) : null;
  let j = {};
  if (o.method && o.method !== 'GET') { sent.push([o.method, u, body]); j = { id: 'd1', htmlLink: 'https://cal' }; if (o.method === 'DELETE') return { ok: true, status: 204, json: async () => ({}) }; }
  else if (/drafts\?/.test(u)) j = { drafts: [{ id: 'd1' }] };
  else if (/drafts\/d1/.test(u)) j = { id: 'd1', message: { id: version, payload: { mimeType: 'text/plain', headers: [{ name: 'To', value: 'budi@x.id' }, { name: 'Subject', value: 'Halo' }], body: { data: Buffer.from('Isi suratnya').toString('base64url') } } } };
  else if (/messages\?/.test(u)) j = { messages: from.map((_, i) => ({ id: String(i) })) };
  else if (/messages\//.test(u)) j = { threadId: 't1', payload: { headers: [{ name: 'From', value: from[Number(u.match(/messages\/(\d)/)[1])] }, { name: 'Subject', value: 'Invoice' }, { name: 'Message-ID', value: '<m1@x>' }] } };
  else if (/calendars\/primary/.test(u)) j = { items: events };
  return { ok: true, status: 200, json: async () => j };
};
const run = async (name, args, yes = true) => { const asked = []; const out = await actions.execute(name, args, { confirm: async (q) => { asked.push(q); return yes; } }); return { out, asked }; };

test('a read-only login changes nothing and says how to fix it', async () => {
  login('https://www.googleapis.com/auth/calendar.readonly');
  for (const [n, a] of [['calendar_change', { action: 'create', title: 'x', start: '2026-12-24 10:00' }], ['email_draft', { to: 'a@b.co', subject: 's', body: 'b' }], ['email_send', {}]]) {
    const r = await run(n, a); assert.match(r.out, /only read so far/, n); assert.equal(r.asked.length, 0);
  }
  assert.equal(sent.length, 0);
});
test('events: asked first with the exact time; No means nothing; guests are named', async () => {
  login(ALL); sent = [];
  const a = { action: 'create', title: 'Meeting Budi', start: '2026-12-24 15:00', guests: ['budi@x.id'] };
  let r = await run('calendar_change', a, false);
  assert.match(r.asked[0], /Meeting Budi.*24 Desember.*15[.:]00.*16[.:]00[\s\S]*budi@x\.id/); assert.equal(sent.length, 0);
  r = await run('calendar_change', { ...a });
  assert.match(r.out, /^Created/); assert.equal(sent[0][2].start.dateTime, '2026-12-24T08:00:00.000Z'); assert.match(sent[0][1], /sendUpdates=all/);
  assert.match((await run('calendar_change', { action: 'create', title: 'x', start: '2026-02-31 10:00' })).out, /^Failed/);
  assert.match((await run('calendar_change', { ...a, guests: ['Budi'] })).out, /not an email/);
});
test('change and delete: the one that is meant, or a question back', async () => {
  const e = (id, summary, extra) => ({ id, summary, start: { dateTime: '2026-12-24T12:00:00Z' }, end: { dateTime: '2026-12-24T13:30:00Z' }, ...extra });
  events = [e('1', 'Futsal kantor'), e('2', 'Futsal alumni'), e('3', 'Dentist')]; sent = [];
  assert.match((await run('calendar_change', { action: 'delete', which: 'futsal' })).out, /more than one/); assert.equal(sent.length, 0);
  assert.match((await run('calendar_change', { action: 'change', which: 'futsal kantor', start: '2026-12-25 19:00' })).out, /^Changed/);
  assert.equal(new Date(sent[0][2].end.dateTime) - new Date(sent[0][2].start.dateTime), 90 * 60000); // as long as it was
  assert.match((await run('calendar_change', { action: 'delete', which: 'dentist' })).out, /^Deleted/); assert.equal(sent[1][0], 'DELETE');
  assert.match((await run('calendar_change', { action: 'delete', which: '' })).out, /^Failed/);
});
test('mail: a draft sends nothing; sending shows the draft itself and refuses one that changed', async () => {
  sent = [];
  let r = await run('email_draft', { to: 'Budi', subject: 'Halo', body: 'Isi' });
  assert.match(r.out, /not sent.*budi@x\.id/); assert.ok(sent.every(([, u]) => !/send$/.test(u)));
  r = await run('email_draft', { reply_to: 'Budi', body: 'Oke' });
  const raw = Buffer.from(sent[1][2].message.raw, 'base64url').toString();
  assert.match(raw, /Subject: Re: Invoice\r\nIn-Reply-To: <m1@x>/); assert.equal(sent[1][2].message.threadId, 't1');
  from = ['Budi A <a@x.id>', 'Budi B <b@x.id>'];
  assert.match((await run('email_draft', { to: 'Budi', subject: 's', body: 'b' })).out, /more than one person/);
  sent = [];
  assert.match((await run('email_send', {}, false)).asked[0], /budi@x\.id[\s\S]*Isi suratnya/); assert.equal(sent.length, 0);
  const out = await actions.execute('email_send', {}, { confirm: async () => { version = 'v2'; return true; } });
  assert.match(out, /changed after the question/); assert.equal(sent.length, 0);
  assert.match((await run('email_send', {})).out, /^Sent to budi/); assert.match(sent[0][1], /drafts\/send$/);
});
test('headers can\'t be smuggled in, long Indonesian subjects survive', () => {
  const m = gw.mime({ to: 'a@b.co', subject: 'Hai\r\nBcc: x@y.z', body: 'é' });
  assert.ok(!/^Bcc:/m.test(m));
  const long = 'Pembaruan “laporan” minggu ini — tolong dicek ya 🙂 terima kasih banyak semuanya';
  const h = gw.mime({ to: 'a@b.co', subject: long, body: '' }).split('MIME-Version')[0].split('Subject: ')[1];
  assert.equal([...h.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((x) => Buffer.from(x[1], 'base64').toString()).join(''), long);
  assert.ok(!gw.isMail('a@b.co, c@d.e'));
});
