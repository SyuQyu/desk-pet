// Focus mode on a fast clock, no Electron: `node scripts/test-focus.js`.
// One "minute" lasts 0.4 s. Checks the full cycle (focus → break → auto-start → long break), today's count,
// WhatsApp held/let through and summarized at the break, the distraction tease, the tray menu and stopping.
process.env.PET_FOCUS_SECS_PER_MIN = '0.4';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const focus = require('../focus');
const actions = require('../actions');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-test-'));
const conf = { character: 'female', focus: { minutes: 3, shortBreak: 2, longBreak: 4, longEvery: 2, autoStart: true,
  letThrough: ['mama'], nudges: true, distractions: ['steam', 'youtube'] } };
const said = [], states = [], released = [];
let fg = { ok: true, proc: 'code', title: 'focus.js - Visual Studio Code' };
focus.init({ userDir: dir, config: () => conf, character: () => conf.character,
  emit: (ch, p) => (ch === 'focus-say' ? said.push(p) : states.push(p.phase)),
  confirm: async () => true, releaseHeld: (m) => released.push(...m.map((x) => x.name)), foreground: async () => fg, changed: () => {} });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name) => console.log('ok -', name);

(async () => {
  // Voice/chat commands that work without the AI.
  const q = (t) => JSON.stringify(actions.quickCommand(t));
  assert.equal(q('fokus 25 menit'), '{"name":"focus_mode","args":{"action":"start","minutes":25}}');
  assert.equal(q('mode fokus'), '{"name":"focus_mode","args":{"action":"start"}}');
  assert.equal(q('udahan fokusnya'), '{"name":"focus_mode","args":{"action":"stop"}}');
  assert.equal(q('stop focus'), '{"name":"focus_mode","args":{"action":"stop"}}');
  assert.equal(q('aku susah fokus'), 'null');
  ok('quick commands');

  // Tray: start from the menu.
  const t = focus.trayItem();
  assert.deepEqual(t.submenu.map((i) => i.label).filter(Boolean), ['Today: 0 sessions', 'Start focus (3 min)', 'Start focus (50 min)']);
  t.submenu.find((i) => i.label === 'Start focus (3 min)').click();
  assert.equal(focus.publicState().phase, 'focus');
  assert.deepEqual(focus.trayItem().submenu.map((i) => i.label).filter(Boolean), ['Focusing · 3 min left', 'Stop focus']);
  ok('tray start');

  // WhatsApp: held unless let through.
  assert.equal(focus.shouldHold('Budi'), true);
  assert.equal(focus.shouldHold('Mama Sayang'), false);
  focus.hold({ name: 'Budi', text: 'jadi main?' }); focus.hold({ name: 'Budi', text: 'woi' });
  ok('WhatsApp held / let through');

  // Distraction tease (checked every 10 s, so wait for one check inside a longer session).
  focus.stop(true); said.length = 0;
  focus.start(40);
  fg = { ok: true, proc: 'chrome', title: 'lofi - YouTube - Google Chrome' };
  await sleep(10500);
  assert.ok(said.some((s) => s.emotion === 'annoyed' && /youtube/i.test(s.text)), 'teased about YouTube');
  ok('distraction tease');
  focus.stop(true);
  fg = { ok: true, proc: 'code', title: '' };

  // Full cycle: focus 1.2 s → short break 0.8 s → auto-start → focus → long break.
  said.length = 0; states.length = 0; released.length = 0;
  focus.start();
  focus.hold({ name: 'Budi', text: 'jadi main?' });
  await sleep(1400);
  assert.equal(focus.publicState().phase, 'break');
  assert.match(said.at(-1).text, /Sesi pertama hari ini/);
  assert.equal(said.at(-1).cheer, true);
  await sleep(6000);
  assert.ok(said.some((s) => /WA dari Budi/.test(s.text)), 'held messages summarized');
  assert.ok(released.includes('Budi'), 'held messages handed back');
  assert.ok(said.some((s) => /Istirahat panjang/.test(s.text) && /2 sesi hari ini/.test(s.text)), 'long break after 2');
  ok('cycle with auto-start, long break, today count');

  console.log('status:', focus.status());
  focus.stop(true);
  assert.equal(focus.publicState().phase, 'off');
  assert.equal(focus.shouldHold('Budi'), false);
  ok('stop');
  const days = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'focus.json'), 'utf8')).days;
  assert.ok(Object.values(days)[0] >= 2);
  ok('stats saved');
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
