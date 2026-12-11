// Wake-name matcher (src/wake.js is an ES module for the renderer; copy it to .mjs so plain node can import it).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

let afterName;
test.before(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wake-test-'));
  const f = path.join(dir, 'wake.mjs');
  fs.copyFileSync(path.join(__dirname, '..', 'src', 'wake.js'), f);
  ({ afterName } = await import(pathToFileURL(f).href));
});
const NAMES = ['hana', 'hanna', 'hannah'];

test('exact names return what follows', () => {
  assert.strictEqual(afterName('Hana, buka notepad', NAMES), 'buka notepad');
  assert.strictEqual(afterName('hey hanna open youtube', NAMES), 'open youtube');
  assert.strictEqual(afterName('Hannah!', NAMES), '');
  assert.strictEqual(afterName('ok hana.', NAMES), '');
});
test('one-letter-off only for long names (hannah ~ hanah/hannaa)', () => {
  assert.strictEqual(afterName('hanah tolong', NAMES), 'tolong');
  assert.strictEqual(afterName('hannaa tolong', NAMES), 'tolong');
});
test('look-alikes must not match', () => {
  for (const t of ['hand me that', 'hanya sebentar', 'handle it', 'banana', 'hello there', '']) {
    assert.strictEqual(afterName(t, NAMES), null, JSON.stringify(t));
  }
});
test('single configured name', () => {
  assert.strictEqual(afterName('hana jam berapa', ['hana']), 'jam berapa');
  assert.strictEqual(afterName('hand', ['hana']), null);
});
