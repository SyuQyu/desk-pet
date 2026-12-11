// PC <-> server memory sync (memory.merge): new facts cross over, newer edits win, forgets stick.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const memory = require('../memory');

const fresh = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-sync-'));
  memory.init({ dir, cfg: {}, call: async () => '' });
  return dir;
};
const texts = () => memory.list().map((f) => f.text).sort();

test('facts from the other side are added, near-duplicates collapse', () => {
  fresh();
  memory.add('User is allergic to shrimp.', 'health');
  const pc = JSON.parse(JSON.stringify(memory.exportState()));
  fresh();
  memory.add('User works at a design studio.', 'identity');
  memory.add('User is allergic to shrimp', 'health'); // same fact written on the server
  memory.merge(pc);
  assert.deepStrictEqual(texts().length, 2, texts().join(' | '));
});

test('a forget on one side removes it on the other and is not undone', () => {
  fresh();
  const f = memory.add('User likes durian.', 'preference');
  const before = JSON.parse(JSON.stringify(memory.exportState()));
  memory.remove(f.id);
  const after = JSON.parse(JSON.stringify(memory.exportState()));
  fresh();
  memory.merge(before); // the server got the fact earlier
  assert.deepStrictEqual(texts(), ['User likes durian.']);
  memory.merge(after); // then the forget
  assert.deepStrictEqual(texts(), []);
  memory.merge(before); // an old copy arriving late must not bring it back
  assert.deepStrictEqual(texts(), []);
});

test('the newer edit of the same fact wins', () => {
  fresh();
  const f = memory.add('User lives in Bandung.', 'identity');
  const old = JSON.parse(JSON.stringify(memory.exportState()));
  const newer = JSON.parse(JSON.stringify(old));
  newer.facts[0] = { ...newer.facts[0], text: 'User lives in Jakarta.', updated: f.updated + 1000 };
  memory.merge(newer);
  memory.merge(old);
  assert.deepStrictEqual(texts(), ['User lives in Jakarta.']);
});
