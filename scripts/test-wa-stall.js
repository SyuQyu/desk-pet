// whatsapp.js: a connection that never becomes ready is started again by itself, and not for ever.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { EventEmitter } = require('events');

const made = [];
class Client extends EventEmitter {
  constructor() { super(); this.info = { pushname: 'me' }; made.push(this); }
  async initialize() { setImmediate(() => { this.emit('authenticated'); if (Client.works(made.length)) this.emit('ready'); }); }
  destroy() { this.closed = true; return Client.hangs ? new Promise(() => {}) : Promise.resolve(); }
}
const id = require.resolve('whatsapp-web.js');
require.cache[id] = { id, filename: id, loaded: true, exports: { Client, LocalAuth: class {} } };
process.env.CHROME_PATH = process.execPath; // any file that exists
const wa = require('../whatsapp');
const tick = () => new Promise((r) => setImmediate(() => setImmediate(() => setImmediate(r))));

test('stuck while connecting: started again until it is ready', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  Client.works = (n) => n >= 3;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-wa-')), seen = [];
  wa.start(dir, { status: (s) => seen.push(s.status) }); await tick();
  assert.equal(wa.getState().status, 'connecting');
  t.mock.timers.tick(44000); await tick(); assert.equal(made.length, 1); // patient first
  t.mock.timers.tick(2000); await tick(); assert.equal(made.length, 2); assert.ok(made[0].closed);
  t.mock.timers.tick(91000); await tick(); assert.equal(made.length, 3);
  assert.equal(wa.getState().status, 'ready'); assert.ok(!seen.includes('off'));
  made[0].emit('disconnected', 'late'); assert.equal(wa.getState().status, 'ready'); // the old one has no say
  t.mock.timers.tick(999000); await tick(); assert.equal(made.length, 3); // ready: left alone
  await wa.stop();
});
test('downloading the chats after a new login is not a hang', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  Client.works = () => false;
  const init = Client.prototype.initialize; Client.prototype.initialize = async () => {}; // stays at "starting"
  const from = made.length;
  wa.start(os.tmpdir(), {}); await tick();
  for (let i = 0; i < 5; i++) { t.mock.timers.tick(14 * 60000); made.at(-1).emit('loading_screen', i); await tick(); }
  assert.equal(made.length - from, 1);
  t.mock.timers.tick(16 * 60000); await tick(); assert.equal(made.length - from, 2); // silent for 15 minutes: again
  await wa.stop(); Client.prototype.initialize = init;
});
test('it gives up after a few times, and a stop is final', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  Client.works = () => false;
  const from = made.length;
  wa.start(os.tmpdir(), {}); await tick();
  for (let i = 0; i < 8; i++) { t.mock.timers.tick(91000); await tick(); }
  assert.equal(made.length - from, 5); assert.equal(wa.getState().status, 'error');
  wa.start(os.tmpdir(), {}); await tick(); await wa.stop();
  const n = made.length; t.mock.timers.tick(999000); await tick(); assert.equal(made.length, n);
});
