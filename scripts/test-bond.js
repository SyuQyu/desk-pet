// How close they are (bond.js), what she notices of the user's work (main/around.js), and what she does with it (src/pet/fits.js).
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const bond = require('../bond');
const memory = require('../memory');
const actions = require('../actions');
const DAY = 86400000;
const start = (opts) => { bond._test.off(); bond._test.set({}); bond.init(fs.mkdtempSync(path.join(os.tmpdir(), 'bond-')), opts); };

test('grows by talking, a bounded amount a day, and never shrinks', () => {
  start();
  assert.strictEqual(bond.view().stage, 0);
  for (let i = 0; i < 60; i++) bond.turn();
  assert.strictEqual(bond._test.points(), 15, 'one long day is still one day');
  const days = {}; for (let i = 0; i < 20; i++) days[`2026-11-${String(i + 1).padStart(2, '0')}`] = { pc: 9, srv: 9 };
  bond._test.set({ days, since: Date.now() - 40 * DAY });
  assert.strictEqual(bond._test.points(), 300);
  assert.strictEqual(bond.view().name, 'close friends');
  assert.match(bond.promptBlock('halo'), /close friends, 40 days since you met[\s\S]*just become close friends/);
  bond.said();
  assert.doesNotMatch(bond.promptBlock('halo'), /just become/);
});
test('someone she already remembers things about is no stranger', () => {
  start({ facts: Array.from({ length: 40 }, () => ({ created: Date.now() - 12 * DAY })) });
  assert.strictEqual(bond.view().name, 'friends');
  assert.strictEqual(bond.view().days, 12);
  assert.doesNotMatch(bond.promptBlock('halo'), /just become/);
});
test('inside jokes come from the memory pass, once, and can be dropped', async () => {
  start();
  memory.init({ dir: fs.mkdtempSync(path.join(os.tmpdir(), 'mem-')), cfg: {}, call: null });
  memory.applyChanges({ add: [], moments: [{ text: 'They call the server fan "the helicopter"', kind: 'joke' }] });
  memory.applyChanges({ moments: [{ text: 'They call the server fan the helicopter.', kind: 'joke' }, { text: 'ok' }] });
  assert.strictEqual(bond.moments().length, 1);
  assert.match(bond.promptBlock('itu helicopter bunyi lagi'), /helicopter.*running joke/);
  assert.match(await bond.tools.our_bond.run({ action: 'remove', text: 'server fan helicopter' }), /^Dropped/);
  assert.match(await bond.tools.our_bond.run({ action: 'save', text: 'Kopi sachet itu namanya bensin' }), /^Kept/);
  memory.clear();
  assert.strictEqual(bond.moments().length, 0, '"forget everything" takes these along');
});
test('both sides end up the same, nothing counted twice, starting over wins', () => {
  start(); bond.turn('pc'); bond.turn('pc'); bond.learn([{ text: 'Friday is officially noodle day' }]);
  const pc = structuredClone(bond.exportState());
  start(); bond.turn('srv'); bond.merge(pc); bond.merge(pc);
  assert.strictEqual(bond._test.points(), 3);
  assert.strictEqual(bond.moments().length, 1);
  bond.remove(bond.moments()[0].id); bond.merge(pc);
  assert.strictEqual(bond.moments().length, 0, 'a removed one stays away');
  bond.reset(); bond.merge(pc);
  assert.strictEqual(bond._test.points(), 0);
});
test('off with memory', () => {
  start({ enabled: () => false }); bond.turn(); bond.learn([{ text: 'something funny between them' }]);
  assert.strictEqual(bond.promptBlock('halo'), ''); assert.strictEqual(bond._test.points(), 0); assert.strictEqual(bond.moments().length, 0);
  start({ enabled: () => true });
});
test('asking about it reaches the tool', () => {
  for (const t of ['kita udah sedeket apa?', 'inside joke kita apa aja', 'how close are we?', 'seberapa deket kita sekarang']) assert.ok(bond.sounds(t), t);
  for (const t of ['kita meeting jam berapa', 'deket kantor ada kopi apa', 'close the window', 'rumah makan deket sini']) assert.ok(!bond.sounds(t), t);
  assert.ok(actions.TOOLS.our_bond);
});

test('what is read out of the windows: a call, a song, nothing else', () => {
  const { fromWindows, songIn } = require('../main/around');
  assert.strictEqual(songIn('Coldplay - Fix You'), 'Coldplay - Fix You');
  for (const t of ['', 'Spotify', 'Spotify Free', 'Spotify Premium']) assert.strictEqual(songIn(t), null, t);
  const w = (proc, title) => ({ proc, title });
  assert.deepStrictEqual(fromWindows([w('chrome', 'Meet - abc-defg-hij - Google Chrome')]), { call: true, song: null });
  assert.strictEqual(fromWindows([w('Zoom', 'Zoom Meeting')]).call, true);
  assert.strictEqual(fromWindows([w('Spotify', 'Tulus - Hati-Hati di Jalan')]).song, 'Tulus - Hati-Hati di Jalan');
  for (const x of [w('Spotify', 'Spotify Premium'), w('chrome', 'Meeting notes - Google Docs'), w('chrome', 'How to meet people - Google Chrome'), w('Code', 'meet.js - desk-pet')]) assert.deepStrictEqual(fromWindows([x]), { call: false, song: null }, x.title);
});
test('what she picks follows the user', async () => {
  const { fits } = await import(`data:text/javascript,${encodeURIComponent(fs.readFileSync(path.join(__dirname, '../src/pet/fits.js'), 'utf8'))}`);
  assert.deepStrictEqual(fits('laptop', 6, 300, {}, 12), [6, 300]);
  assert.ok(fits('laptop', 6, 300, { work: 'code' }, 12)[0] > 20);
  assert.strictEqual(fits('music', 0, 260, {}, 12), null);
  assert.ok(fits('music', 0, 260, { music: true }, 12)[0] > 20);
  for (const n of ['music', 'dance', 'guitar', 'glitch', 'climb', 'walk', 'pc', 'peek']) assert.strictEqual(fits(n, 6, 60, { work: 'meet', music: true }, 12), null, n);
  assert.ok(fits('bed', 7, 260, {}, 1)[0] > fits('bed', 7, 260, {}, 13)[0]);
});
test('the new things she can be asked to do', () => {
  const is = { 'ngopi yuk': 'coffee', 'baca buku dong': 'read', 'ngemil yuk': 'snack', 'main gitar dong': 'guitar', 'gitaran buat aku': 'guitar', 'play your guitar': 'guitar', 'dengerin musik yuk': 'music', 'hana ngopi dong': 'coffee', 'udahan ngopinya': 'stop' };
  for (const [t, want] of Object.entries(is)) assert.strictEqual(actions.petCommand(t)?.args.activity, want, t);
  for (const t of ['puterin musik', 'play music', 'aku mau ngopi dulu ya', 'cariin tempat ngopi', 'buku apa yang bagus', 'beli gitar di mana', 'main lagu tulus']) assert.strictEqual(actions.petCommand(t), null, t);
});
