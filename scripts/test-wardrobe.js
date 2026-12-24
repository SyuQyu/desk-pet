// Clothes and the laptop/phone/PC: what counts as asking for them, the tool, and that names agree everywhere.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { WARDROBE, NAMES, tools, command } = require('../wardrobe');
const actions = require('../actions');

test('asking for clothes in plain words', () => {
  const is = { 'ganti baju dong': 'random', 'ganti baju': 'random', 'pake piyama': 'pajamas', 'pakai baju tidur dong': 'pajamas', 'ganti ke baju santa': 'santa', 'pake seragam sekolah yuk': 'sailor',
    'pake sweater': 'cozy', 'ganti baju olahraga': 'sporty', 'change your outfit': 'random', 'wear your pajamas': 'pajamas', 'pake baju biasa lagi': 'everyday', 'ganti baju yang lain dong': 'random' };
  for (const [t, want] of Object.entries(is)) assert.strictEqual(command(t), want, t);
  // About the user, or about something else: not a command.
  for (const t of ['aku mau ganti baju dulu ya', 'baju apa yang cocok buat kondangan', 'pake excel aja', 'ganti lagu', 'ganti baju di keranjang tokopedia ku sama yang biru', 'pakai bahasa indonesia', 'change the volume', 'beliin baju'])
    assert.strictEqual(command(t), null, t);
});
test('quick commands for her laptop, phone and PC', () => {
  const is = { 'main hp dong': 'phone', 'main laptop yuk': 'laptop', 'main pc': 'pc', 'main game dong': 'pc', 'hana main hp': 'phone', 'nonton tv yuk': 'watch_tv' };
  for (const [t, want] of Object.entries(is)) assert.strictEqual(actions.quickCommand(t)?.args?.activity, want, t);
  assert.strictEqual(actions.quickCommand('ganti baju dong')?.name, 'change_outfit');
  for (const t of ['buka laptop', 'hp ku ilang', 'game apa yang seru', 'cek pc ku']) assert.notStrictEqual(actions.quickCommand(t)?.name, 'pet_activity', t);
});
test('the tool says what she wears, or why not', async () => {
  const run = (outfit, back) => tools.change_outfit.run({ outfit }, { petActivity: async (a, o) => { assert.strictEqual(a, 'outfit'); assert.strictEqual(o.outfit, outfit); return back; } });
  assert.match(await run('pajamas', 'wearing female pajamas'), /Now wearing: pajamas \(lavender/);
  assert.match(await run('auto', 'wearing male varsity auto'), /varsity jacket.*by yourself/s);
  assert.match(await run('list', 'list male everyday'), /Wearing now: everyday.*techwear/s);
  assert.match(await run('sailor', 'Failed: no such outfit'), /^Failed/);
  assert.match(await tools.change_outfit.run({ outfit: 'santa' }, {}), /^Failed/);
});
test('every outfit has a name in the wardrobe and is painted in outfits.js', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/pet/outfits.js'), 'utf8');
  const painted = (from, to) => [...src.slice(src.indexOf(from), src.indexOf(to)).matchAll(/^ {2}(\w+): \{/gm)].map((m) => m[1]);
  assert.deepStrictEqual(['everyday', ...painted('const HERS', 'const HIS')], Object.keys(WARDROBE.female));
  assert.deepStrictEqual(['everyday', ...painted('const HIS', 'export const OUTFITS')], Object.keys(WARDROBE.male));
  assert.ok(NAMES.includes('varsity') && NAMES.includes('sailor'));
});
