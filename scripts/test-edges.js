// Peeking and sitting only on an edge that can be seen. Run: node --test scripts/test-edges.js
const test = require('node:test');
const assert = require('node:assert');
const { openEdge, edgeOpen } = require('../main/edges');
const t = { x: 100, y: 300, w: 800, h: 500 }, o = { up: 90, down: 40, min: 260 };

test('nothing in front: the whole edge is free', () => assert.deepEqual(openEdge(t, [], o), [{ x0: 100, x1: 900 }]));
test('a maximized window in front covers it: no place to peek', () => assert.deepEqual(openEdge(t, [{ x: 0, y: 0, w: 1920, h: 1040 }], o), []));
test('a window over one half leaves the other half', () => assert.deepEqual(openEdge(t, [{ x: 500, y: 100, w: 900, h: 600 }], o), [{ x0: 100, x1: 500 }]));
test('a window over the middle: only pieces that are wide enough', () => assert.deepEqual(openEdge(t, [{ x: 300, y: 200, w: 200, h: 300 }], o), [{ x0: 500, x1: 900 }]));
test('a window lower down, or right above her head, is not in the way', () => assert.equal(openEdge(t, [{ x: 0, y: 360, w: 1900, h: 600 }, { x: 0, y: 0, w: 1900, h: 200 }], o)[0].x1, 900));
test('edgeOpen: the stretch she uses must be free in one piece', () => {
  assert.ok(edgeOpen(t, [{ x: 600, y: 200, w: 200, h: 300 }], 200, 400, o));
  assert.ok(!edgeOpen(t, [{ x: 350, y: 200, w: 200, h: 300 }], 200, 400, o));
});
