// Her Discord status (main/presence.js) without Discord: which scene, which line, what may be in it and the wire format.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { LINES, REMARKS } = require('../main/presence-lines');
const presence = require('../main/presence');
const { sceneOf, choose, pools, kindOf, frame, unframe, fill, fit, PIC } = presence._test;
const actions = require('../actions');

test('what she is doing decides the scene', () => {
  const s = (p, ...r) => sceneOf({ mode: 'idle', emotion: 'neutral', ...p }, ...r);
  assert.equal(s({}), 'idle'); assert.equal(s({ mode: 'walk' }), 'walk'); assert.equal(s({ activity: 'tv' }), 'tv');
  assert.equal(s({ activity: 'bed' }), 'bed'); assert.equal(s({ activity: 'bed', mode: 'sleep' }), 'sleep');
  assert.equal(s({ activity: 'tv' }, 'focus'), 'focus'); assert.equal(s({ carried: true }, 'focus'), 'carried');
  assert.equal(s({}, 'off', 700), 'away'); assert.equal(s({ emotion: 'annoyed' }), 'annoyed'); assert.equal(s({ dance: true }), 'dance');
  assert.equal(s({ emotion: 'sad' }), 'idle');
});

test('every line fits Discord, has a known verb and known counts, and every scene has a picture', () => {
  const dir = path.join(__dirname, '..', 'docs', 'presence');
  for (const [scene, langs] of Object.entries(LINES)) {
    assert.ok(langs.id?.length && langs.en?.length, scene);
    for (const l of [...langs.id, ...langs.en]) {
      assert.ok(['play', 'listen', 'watch', 'compete'].includes(l[0]), l[1]);
      for (const t of [l[1], l[2]]) {
        assert.ok(t.length >= 2 && t.length <= 110, t);
        for (const m of t.matchAll(/\{(\w+)\}/g)) assert.ok(['pokes', 'dances', 'naps', 'shows', 'carries', 'hours'].includes(m[1]), t);
      }
      assert.ok(l[3] === undefined || l[3] === 'f' || l[3] === 'm');
    }
    for (const who of ['hana', 'ren']) assert.ok(fs.existsSync(path.join(dir, `${who}-${PIC[scene] || 'idle'}.gif`)), `${who} ${scene}`);
  }
  assert.ok(REMARKS.id.length > 3 && REMARKS.en.length > 3);
});

test('lines change, counts wait until there is something to count, his lines are not hers', () => {
  assert.equal(fill(['play', 'poked {pokes} times', 'x'], { pokes: 1 }), null);
  assert.deepEqual(fill(['play', 'poked {pokes} times', '{hours}h'], { pokes: 12, mins: 190 }), ['play', 'poked 12 times', '3h']);
  const seen = [];
  for (let i = 0; i < 400; i++) {
    const l = choose('idle', { who: 'male', langs: ['id', 'en'], c: {}, d: new Date('2026-12-23T14:00') });
    assert.ok(!/[{}]/.test(l.details + l.state)); assert.notEqual(l.state, 'e-eh, gak nunggu kok!');
    if (i) assert.notEqual(l.details, seen[i - 1]);
    seen.push(l.details);
  }
  assert.ok(new Set(seen).size > 12);
  for (const sc of Object.keys(LINES)) assert.ok(choose(sc, { langs: ['en'] }).details, sc);
});

test('while focusing or away only that; the user\'s work only as a kind', () => {
  assert.deepEqual(pools('focus', 'game').map((p) => p[0]), ['focus']);
  assert.ok(pools('idle', 'code', new Date('2026-12-23T14:00')).some((p) => p[0] === 'code'));
  assert.ok(pools('idle', null, new Date('2026-12-23T01:00')).some((p) => p[0] === 'late'));
  assert.equal(kindOf('Code.exe'), 'code'); assert.equal(kindOf('blender'), 'design'); assert.equal(kindOf('RobloxPlayerBeta'), 'game');
  assert.equal(kindOf('chrome'), null); assert.equal(kindOf('WhatsApp'), null); assert.equal(kindOf(undefined), null);
});

test('messages on the pipe: cut in pieces, two at once, nonsense refused', () => {
  const a = frame(1, { x: 'é' }), b = frame(3, { y: 1 }), all = Buffer.concat([a, b]);
  assert.deepEqual(unframe(all).list, [{ op: 1, data: { x: 'é' } }, { op: 3, data: { y: 1 } }]);
  const r = unframe(all.subarray(0, a.length + 5)); assert.equal(r.list.length, 1); assert.equal(r.rest.length, 5);
  assert.throws(() => unframe(Buffer.from('ffffffffffffffff', 'hex')));
  assert.equal(fit('a'), 'a '); assert.equal(fit('x'.repeat(300)).length, 120); assert.equal(fit('hi @everyone\nyo'), 'hi everyone yo');
});

test('the discord_status tool: only with the PC, words go through', async () => {
  assert.match(await actions.execute('discord_status', { action: 'on' }, {}), /^Failed/);
  let got; const ctx = { discordStatus: (a, o) => { got = [a, o]; return 'ok'; } };
  assert.equal(await actions.execute('discord_status', { action: 'set', text: 'lagi mager', hours: 2 }, ctx), 'ok');
  assert.deepEqual(got, ['set', { text: 'lagi mager', hours: 2 }]);
});
