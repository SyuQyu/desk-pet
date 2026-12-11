// The real whatsapp.js message handler with a stand-in whatsapp-web.js: a watched sender's message is noted,
// deleted "for me" and not announced; muted chats are still watched; others are announced as usual.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');

let onMessage = null;
class FakeClient {
  constructor() { this.info = { pushname: 'me' }; }
  on(ev, fn) { if (ev === 'message') onMessage = fn; if (ev === 'ready') this.ready = (this.ready || []).concat(fn); }
  initialize() { setTimeout(() => this.ready.forEach((f) => f()), 0); return Promise.resolve(); }
  destroy() { return Promise.resolve(); }
}
const load = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'whatsapp-web.js') return { Client: FakeClient, LocalAuth: class {} };
  return load.call(this, req, ...rest);
};
process.env.CHROME_PATH = process.execPath; // any file that exists
const wa = require('../whatsapp');
const wawatch = require('../wawatch');

const msgFrom = (who, text, { muted = false, group = null } = {}) => {
  const m = {
    fromMe: false, isStatus: false, from: '628111@c.us', type: 'chat', body: text, timestamp: Math.floor(Date.now() / 1000),
    deleted: null,
    getChat: async () => ({ id: { _serialized: '628111@c.us' }, isGroup: !!group, name: group || who, isMuted: muted, archived: false }),
    getContact: async () => ({ id: { _serialized: '628111@c.us' }, name: who, pushname: who, number: '628111', isMyContact: true }),
    delete: async (everyone) => { m.deleted = everyone; return true; },
  };
  return m;
};

test('watched sender: noted, deleted for me, not announced; others announced', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-waflow-'));
  const announced = [];
  await wa.start(dir, { status() {}, message: (m) => announced.push(m) });
  await new Promise((r) => setTimeout(r, 20));
  wawatch.add('Deyyy', { del: true });

  const a = msgFrom('Deyyy', 'dah tidur lu?');
  await onMessage(a);
  assert.strictEqual(a.deleted, false, 'deleted for me only');
  assert.strictEqual(announced.length, 0, 'not announced');
  assert.deepStrictEqual(wawatch.readNotes('deyyy').map((n) => n.text), ['dah tidur lu?']);

  const b = msgFrom('Deyyy', 'woi', { muted: true }); // muted chat: still watched
  await onMessage(b);
  assert.strictEqual(b.deleted, false);
  assert.strictEqual(wawatch.readNotes('deyyy').length, 2);

  const g = msgFrom('Deyyy', 'halo grup', { group: 'Kantor' }); // in a group: her rule doesn't apply
  await onMessage(g);
  assert.strictEqual(g.deleted, null);
  assert.strictEqual(announced.length, 1);

  const c = msgFrom('Mama', 'pulang jam berapa?');
  await onMessage(c);
  assert.strictEqual(c.deleted, null, 'others untouched');
  assert.strictEqual(announced.length, 2);
  assert.ok(fs.existsSync(path.join(dir, 'data', 'wa-notes.json')), 'notes saved to disk');
  await wa.stop();
});
