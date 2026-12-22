// actions.quickCommand: `node --require ./scripts/stub-electron.js --test scripts/test-quick.js`
const test = require('node:test');
const assert = require('node:assert');
delete process.env.MONID_API_KEY;
const { quickCommand } = require('../actions');
const q = (t) => quickCommand(t);

test('open app / folder / site, ID + EN', () => {
  assert.deepStrictEqual(q('open notepad'), { name: 'open_app', args: { name: 'notepad' } });
  assert.deepStrictEqual(q('buka notepad'), { name: 'open_app', args: { name: 'notepad' } });
  assert.deepStrictEqual(q('Buka Notepad dong'), { name: 'open_app', args: { name: 'notepad' } });
  assert.deepStrictEqual(q('tolong buka aplikasi calculator ya'), { name: 'open_app', args: { name: 'calculator' } });
  assert.strictEqual(q('open youtube').name, 'open_url');
  assert.strictEqual(q('buka youtube').args.url, 'youtube');
});
test('domains and URLs', () => {
  assert.deepStrictEqual(q('buka github.com'), { name: 'open_url', args: { url: 'github.com' } });
  assert.deepStrictEqual(q('open https://example.org/a/b'), { name: 'open_url', args: { url: 'https://example.org/a/b' } });
  assert.deepStrictEqual(q('open web.whatsapp.com/x'), { name: 'open_url', args: { url: 'web.whatsapp.com/x' } });
});
test('web and youtube search', () => {
  assert.deepStrictEqual(q('google resep nasi goreng'), { name: 'web_search', args: { query: 'resep nasi goreng' } });
  assert.strictEqual(q('cari resep nasi goreng'), null); // finding out is browse_web, through the tool model
  assert.deepStrictEqual(q('search cats on youtube'), { name: 'web_search', args: { query: 'cats', site: 'youtube' } });
  assert.deepStrictEqual(q('cari lagu santai di youtube'), { name: 'web_search', args: { query: 'lagu santai', site: 'youtube' } });
});
test('focus commands', () => {
  assert.deepStrictEqual(q('fokus 25 menit'), { name: 'focus_mode', args: { action: 'start', minutes: 25 } });
  assert.deepStrictEqual(q('stop focus'), { name: 'focus_mode', args: { action: 'stop' } });
});
test('ordinary talk must not trigger', () => {
  for (const t of ['hello', 'apa kabar hari ini?', 'how are you', 'I want to open a bakery someday', 'kemarin aku buka toko', 'what is the weather', '', 'terima kasih ya']) {
    assert.strictEqual(q(t), null, JSON.stringify(t));
  }
});
test('asking her to do things with her body (pet_activity)', () => {
  const a = (t) => q(t)?.name === 'pet_activity' ? q(t).args : null;
  assert.deepStrictEqual(a('tiduran dong'), { activity: 'bed' });
  assert.deepStrictEqual(a('Hana, rebahan di kasur yuk'), { activity: 'bed' });
  assert.deepStrictEqual(a('tidur sana'), { activity: 'bed', sleep: true });
  assert.deepStrictEqual(a('nonton tv yuk'), { activity: 'watch_tv' });
  assert.deepStrictEqual(a("let's watch tv"), { activity: 'watch_tv' });
  assert.deepStrictEqual(a('ngintip dong'), { activity: 'peek' });
  assert.deepStrictEqual(a('ngintip dari atas'), { activity: 'peek', where: 'top' });
  assert.deepStrictEqual(a('intip dari balik jendela'), { activity: 'peek', where: 'window' });
  assert.deepStrictEqual(a('duduk di atas jendela dong'), { activity: 'sit_window' });
  assert.deepStrictEqual(a('glitch dong'), { activity: 'glitch' });
  assert.deepStrictEqual(a('joget dong'), { activity: 'dance' });
  assert.deepStrictEqual(a('Hana, nari lagi dong'), { activity: 'dance' });
  assert.deepStrictEqual(a('dance for me please'), { activity: 'dance' });
  assert.deepStrictEqual(a('dadah'), { activity: 'wave' });
  assert.deepStrictEqual(a('udahan jogetnya'), { activity: 'stop' });
  assert.deepStrictEqual(a('bangun!'), { activity: 'stop' });
  assert.deepStrictEqual(a('udahan nontonnya'), { activity: 'stop' });
  for (const t of ['aku mau tidur', 'kemarin aku nonton film', 'tv nya rusak', 'jendelanya kebuka', 'I watched tv yesterday', 'ngantuk banget', 'kemarin aku joget di pesta', 'dance music enak ya', 'wave function itu apa']) assert.strictEqual(q(t), null, JSON.stringify(t));
});
