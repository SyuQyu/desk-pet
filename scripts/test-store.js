// store.js: JSON files on the PC; SQLite on the server, importing an old JSON file the first time.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

test('sqlite: imports the old file once, then reads and writes the database', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-store-'));
  const file = path.join(dir, 'data', 'memory.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ facts: [{ id: 'a', text: 'suka biru' }] }));
  delete require.cache[require.resolve('../store')];
  const store = require('../store');
  store.useSqlite(path.join(dir, 'data', 'hana.db'));
  assert.strictEqual(store.read(file).facts[0].text, 'suka biru'); // imported
  fs.unlinkSync(file);
  assert.strictEqual(store.read(file).facts[0].text, 'suka biru'); // now from the database
  store.write(file, { facts: [] });
  assert.deepStrictEqual(store.read(file), { facts: [] });
  assert.strictEqual(fs.existsSync(file), false, 'no JSON file written in database mode');
  assert.strictEqual(store.read(path.join(dir, 'data', 'none.json')), null);
});

test('sqlite: backup writes a full, readable copy', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-store-'));
  delete require.cache[require.resolve('../store')];
  const store = require('../store');
  store.useSqlite(path.join(dir, 'hana.db'));
  store.write(path.join(dir, 'memory.json'), { facts: [{ text: 'suka kopi' }] });
  const copy = path.join(dir, 'backups', 'hana-2026-12-12.db');
  fs.mkdirSync(path.dirname(copy));
  store.backup(copy);
  const { DatabaseSync } = require('node:sqlite');
  const row = new DatabaseSync(copy, { readOnly: true }).prepare("SELECT json FROM docs WHERE name = 'memory.json'").get();
  assert.strictEqual(JSON.parse(row.json).facts[0].text, 'suka kopi');
});
