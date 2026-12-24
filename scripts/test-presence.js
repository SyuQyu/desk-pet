// Her Discord status (main/presence.js) without Discord: which scene, which line, what may be in it and the wire format.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { LINES, REMARKS, MOMENTS, MOODS } = require('../main/presence-lines');
const daily = require('../main/presence-daily');
const presence = require('../main/presence');
const { sceneOf, choose, pools, kindOf, frame, unframe, fill, fit, PIC, MOMENT_PIC, LIGHTS, picture, moodOf, levelOf, inEvent } = presence._test;
const actions = require('../actions');

test('what she is doing decides the scene', () => {
  const s = (p, ...r) => sceneOf({ mode: 'idle', emotion: 'neutral', ...p }, ...r);
  assert.equal(s({}), 'idle'); assert.equal(s({ mode: 'walk' }), 'walk'); assert.equal(s({ activity: 'tv' }), 'tv');
  assert.equal(s({ activity: 'bed' }), 'bed'); assert.equal(s({ activity: 'bed', mode: 'sleep' }), 'sleep');
  assert.equal(s({ activity: 'tv' }, 'focus'), 'focus'); assert.equal(s({ carried: true }, 'focus'), 'carried');
  assert.equal(s({}, 'off', 700), 'away'); assert.equal(s({ emotion: 'annoyed' }), 'annoyed'); assert.equal(s({ dance: true }), 'dance');
  assert.equal(s({ emotion: 'sad' }), 'idle');
});

const KNOWN = ['pokes', 'dances', 'naps', 'shows', 'carries', 'hours', 'days', 'level', 'best', 'allpokes', 'alldances', 'allhours'];
test('every line fits Discord, has a known verb and known counts, and every scene has a picture', () => {
  const dir = path.join(__dirname, '..', 'docs', 'presence');
  for (const [scene, lines] of [...Object.entries(LINES), ...Object.entries(MOMENTS)]) {
    assert.ok(lines.length > 1, scene);
    for (const l of lines) {
      assert.ok(['play', 'listen', 'watch', 'compete'].includes(l[0]), l[1]);
      for (const t of [l[1], l[2]]) {
        assert.ok(t.length >= 2 && t.length <= 110, t);
        for (const m of t.matchAll(/\{(\w+)\}/g)) assert.ok(KNOWN.includes(m[1]), t);
      }
      assert.ok(l[3] === undefined || l[3] === 'f' || l[3] === 'm');
    }
    for (const who of ['hana', 'ren']) assert.ok(fs.existsSync(path.join(dir, `${who}-${(MOMENTS[scene]?.includes(lines[0]) ? MOMENT_PIC : PIC)[scene]}.gif`)), `${who} ${scene}`);
  }
  for (const p of Object.values(LIGHTS).flatMap((l) => Object.values(l))) for (const who of ['hana', 'ren']) assert.ok(fs.existsSync(path.join(dir, `${who}-${p}.gif`)), `${who} ${p}`);
  for (const m of Object.keys(MOODS)) assert.ok(fs.existsSync(path.join(dir, `mood-${m}.png`)), m);
  assert.ok(REMARKS.length > 3);
});

test('lines change, counts wait until there is something to count, his lines are not hers', () => {
  assert.equal(fill(['play', 'poked {pokes} times', 'x'], { pokes: 1 }), null);
  assert.deepEqual(fill(['play', 'poked {pokes} times', '{hours}h'], { pokes: 12, hours: 3 }), ['play', 'poked 12 times', '3h']);
  const seen = [];
  for (let i = 0; i < 400; i++) {
    const l = choose('idle', { who: 'male', c: {}, d: new Date('2026-12-23T14:00') });
    assert.ok(!/[{}]/.test(l.details + l.state)); assert.notEqual(l.state, 'I-I\'m not waiting!');
    if (i) assert.notEqual(l.details, seen[i - 1]);
    seen.push(l.details);
  }
  assert.ok(new Set(seen).size > 12);
  for (const sc of Object.keys(LINES)) assert.ok(choose(sc).details, sc);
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

test('the light in her room follows the clock, her mood what just happened', () => {
  assert.equal(picture('idle', 9), 'idle-day'); assert.equal(picture('idle', 17), 'idle'); assert.equal(picture('idle', 23), 'idle-night'); assert.equal(picture('idle', 3), 'idle-night');
  assert.equal(picture('code', 10), 'code'); assert.equal(picture('code', 22), 'code-night'); assert.equal(picture('paint', 22), 'paint');
  const t = +new Date('2026-12-23T14:00'), night = +new Date('2026-12-23T23:30'), none = { mood: 'calm', at: 0 };
  assert.equal(moodOf('idle', none, t, []), 'calm'); assert.equal(moodOf('idle', none, night, []), 'sleepy'); assert.equal(moodOf('sleep', none, t, []), 'sleepy');
  assert.equal(moodOf('idle', { mood: 'shy', at: t - 60000 }, t, []), 'shy'); assert.equal(moodOf('idle', { mood: 'shy', at: t - 600000 }, t, []), 'calm');
  assert.equal(moodOf('idle', none, t, [1, 2, 3, 4, 5].map((i) => t - i * 1000).reverse()), 'annoyed');
});

test('in a meeting only while one of theirs is going on; levels go up slowly', () => {
  assert.equal(inEvent([[100, 200]], 150), true); assert.equal(inEvent([[100, 200]], 200), false); assert.equal(inEvent([], 1), false);
  assert.deepEqual(pools('idle', 'meet', new Date('2026-12-23T14:00')).find((p) => p[0] === 'meet'), ['meet', 6]);
  assert.equal(kindOf('ms-teams'), 'meet'); assert.equal(kindOf('Zoom.exe'), 'meet');
  const z = { pokes: 0, dances: 0, naps: 0, shows: 0, carries: 0, mins: 0 };
  assert.equal(levelOf(z), 1); const day = levelOf({ ...z, mins: 600, pokes: 10, dances: 5 }), month = levelOf({ ...z, mins: 18000, pokes: 300, dances: 150 });
  assert.ok(day >= 2 && day <= 4 && month > 10 && month < 25, `${day} ${month}`);
});

test('lines written by the AI: only harmless ones, only checked ones, used about half of the time', async () => {
  for (const l of [['watch', 'the wallpaper grass', 'not growing'], ['compete', 'a staring contest with a folder', 'the folder blinked']]) assert.ok(daily.allowed(l), l[1]);
  for (const l of [['sing', 'a song', 'la la'], ['play', 'visit evil.com now', 'free stuff'], ['play', 'hello @everyone', 'hi'], ['watch', 'my human drink beer', 'again'], ['watch', 'x'.repeat(70), 'long'],
    ['play', 'lagi ngoding yang susah', 'aku capek'], ['play', 'pokes: {pokes}', 'ok'], ['play', 'caf\u00e9 time', 'nice'], ['watch', 'their boss', 'angry'], ['compete', 'against the boot sequence', 'i loaded first'], ['play', 'ok then', null], null, 'text']) assert.ok(!daily.allowed(l), JSON.stringify(l));
  const reply = JSON.stringify({ lines: [
    { scene: 'idle', verb: 'watch', details: 'Watching the wallpaper grass', state: 'not growing' }, { scene: 'code', verb: 'watch', details: 'ten lines get deleted', state: 'they were load-bearing' },
    { scene: 'idle', verb: 'play', details: 'desktop security guard', state: 'again' }, { scene: 'nowhere', verb: 'play', details: 'some other place', state: 'huh' }, { scene: 'idle', verb: 'play', details: 'a drunk cursor', state: 'hic' }] });
  const seen = [];
  const think = (verdict) => async (m, o) => { seen.push([JSON.stringify(m), o]); return /You check short joke lines/.test(m[0].content) ? verdict : '```json\n' + reply + '\n```'; };
  const ok = await daily.write({ think: think('{"keep":[1]}'), name: 'Hana' });
  assert.deepEqual(ok, [{ scene: 'idle', l: ['watch', 'the wallpaper grass', 'not growing'] }]);
  assert.ok(!/Pandu|syu\b/i.test(seen.map((x) => x[0]).join(' ')));
  assert.deepEqual(await daily.write({ think: think('looks fine to me'), name: 'Hana' }), []); // no verdict, nothing goes out
  let first = true; const flaky = async (m, o) => { if (first) { first = false; throw new Error('gone'); } assert.ok(!('model' in o)); return think('{"keep":[1,2]}')(m, o); };
  assert.equal((await daily.write({ think: flaky, name: 'Hana' })).length, 2);

  const extra = [{ scene: 'idle', l: ['watch', 'the wallpaper grass', 'not growing'] }];
  let n = 0; for (let i = 0; i < 600; i++) if (choose('idle', { extra, d: new Date('2026-12-23T14:00') }).details === 'the wallpaper grass') n++;
  assert.ok(n > 10 && n < 80, String(n)); // there, but never twice within 14 lines
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'dp-daily-')), f = path.join(dir, 'd.json');
  daily.add(f, { day: '', lines: [{ day: '2020-01-01', scene: 'idle', l: extra[0].l }] }, '2099-01-01', extra);
  assert.equal(daily.load(f).lines.length, 1); assert.equal(daily.load(f).day, '2099-01-01'); fs.rmSync(dir, { recursive: true });
});
