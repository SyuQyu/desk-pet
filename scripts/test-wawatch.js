// WhatsApp watch rules: who matches, add/remove, notes, sync of the rule list.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const w = require('../wawatch');

test('a watched contact matches by name or number, others do not', () => {
  w.init(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-watch-')));
  w.add('Budi', { del: true });
  w.add('+62 812-3456-7890', { del: false });
  assert.ok(w.match({ name: 'Budi Santoso', number: '628111' }));
  assert.ok(w.match({ name: '~budi', number: null }));
  assert.strictEqual(w.match({ name: 'Mama', number: '6281234567890' }).delete, false);
  assert.strictEqual(w.match({ name: 'Andi', number: '628999' }), null);
  w.note(w.match({ name: 'Budi' }), { name: 'Budi', text: 'halo' });
  assert.strictEqual(w.readNotes('budi').length, 1);
  assert.match(w.notesFor('budi chat apa aja hari ini?'), /halo/);
  assert.strictEqual(w.notesFor('halo hana'), '');
  assert.ok(w.remove('budi'));
  assert.strictEqual(w.match({ name: 'Budi' }), null);
});

test('the newer rule list wins when syncing', () => {
  w.init(fs.mkdtempSync(path.join(os.tmpdir(), 'dp-watch-')));
  w.add('A');
  const mine = w.exportRules();
  assert.strictEqual(w.mergeRules({ updated: mine.updated - 1000, rules: [] }), false);
  assert.ok(w.mergeRules({ updated: mine.updated + 1000, rules: [{ who: 'C', delete: true }] }));
  assert.deepStrictEqual(w.list().map((r) => r.who), ['C']);
});
