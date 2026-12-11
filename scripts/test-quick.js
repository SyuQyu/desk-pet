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
