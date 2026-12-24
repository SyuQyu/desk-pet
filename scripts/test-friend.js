// The other character coming over: commands, where they stand, the page's API in their window, and the written talks.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const actions = require('../actions');
const { spot, GAP, entrance, nearer } = require('../main/friend')._test;
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('asking them over and sending them home', () => {
  const is = { 'panggil ren dong': 'friend_visit', 'ajak ren ke sini': 'friend_visit', 'hana panggil ren': 'friend_visit', 'suruh hana main ke sini': 'friend_visit', 'invite ren over': 'friend_visit', 'can you call rem?': 'friend_visit', 'could you call ren please': 'friend_visit', 'bisa panggil ren?': 'friend_visit', 'can you send ren home': 'friend_leave', 'panggil temenmu dong': 'friend_visit',
    'suruh ren pulang': 'friend_leave', 'ren pulang sana': 'friend_leave', 'send ren home': 'friend_leave' };
  for (const [t, want] of Object.entries(is)) assert.strictEqual(actions.petCommand(t)?.args.activity, want, t);
  for (const t of ['panggil aku bos', 'aku pulang ya', 'ajak rendi ke sini', 'suruh rendra pulang', 'call mama', 'jam berapa pulang']) assert.ok(!/friend/.test(actions.petCommand(t)?.args?.activity || ''), t);
  assert.ok(actions.TOOLS.pet_activity.params.activity.enum.includes('friend_visit'));
});
test('next to the pet, on the side with room', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const right = spot({ x: 1580, y: 460 }, area);
  assert.deepStrictEqual([right.side, right.x, right.y], [-1, 1580 - GAP, 460]);
  assert.strictEqual(spot({ x: -40, y: 460 }, area).side, 1, 'at the left edge: on the right');
  assert.strictEqual(spot({ x: 800, y: 460 }, area, 1).side, 1, 'room on both sides: stays where they are');
});
test('they walk in from the edge on their side, or appear in a glitch: never just there', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 }, y = 460;
  const l = entrance({ side: -1, x: 200, y }, area, [area], 0);
  assert.strictEqual(l.how, 'walk'); assert.ok(l.from + 320 / 2 + 80 <= 0, 'starts out of sight'); assert.ok(l.ms > 1500 && l.ms < 7000);
  const r = entrance({ side: 1, x: 1500, y }, area, [area], 0);
  assert.strictEqual(r.how, 'walk'); assert.ok(r.from + 320 / 2 - 80 >= 1920);
  assert.strictEqual(entrance({ side: -1, x: 1400, y }, area, [area], 0).how, 'glitch', 'too far to walk');
  assert.strictEqual(entrance({ side: 1, x: 1500, y }, area, [area, { x: 1920, y: 0, width: 1920, height: 1080 }], 0).how, 'glitch', 'another screen there: the start would be seen');
  assert.strictEqual(entrance({ side: -1, x: 200, y }, area, [area], 0.9).how, 'glitch', 'now and then');
  assert.strictEqual(nearer({ x: 1200 }, area), 1); assert.strictEqual(nearer({ x: 100 }, area), -1);
});
test('their window has every name the page uses, and none that reaches chat, voice or tools', () => {
  const names = (src) => new Set([...src.matchAll(/^ {2}(\w+): /gm)].map((m) => m[1]));
  const mine = names(read('preload.js')), src = read('preload-friend.js');
  const lists = [...src.matchAll(/const (?:ASKS|TELLS) = \[([\s\S]*?)\];/g)].flatMap((m) => [...m[1].matchAll(/'(\w+)'/g)].map((x) => x[1]));
  const theirs = new Set([...names(src), ...lists]);
  for (const n of mine) assert.ok(theirs.has(n), `preload-friend.js misses ${n}`);
  for (const ch of [...src.matchAll(/ipcRenderer\.(?:invoke|send)\('([\w-]+)'/g)].map((m) => m[1])) assert.match(ch, /^friend-/, ch);
});
test('every talk has both languages and a feeling that exists', async () => {
  const { TALKS, POKED } = await import(`data:text/javascript,${encodeURIComponent(read('src/pet/duo-lines.js'))}`);
  for (const t of TALKS) for (const [who, feel, en, id] of t.turns) {
    assert.ok(['h', 'r'].includes(who) && en && id && en.length < 90 && id.length < 90, en);
    assert.ok(['neutral', 'happy', 'annoyed', 'shy', 'sad', 'surprised', 'thinking'].includes(feel), feel);
  }
  for (const w of ['arrive', 'any', 'tv', 'late']) assert.ok(TALKS.some((t) => t.when === w), w);
  assert.ok(POKED.en.length && POKED.id.length);
});
