// spotify.js pure parts: `node --require ./scripts/stub-electron.js --test scripts/test-spotify.js`
const test = require('node:test');
const assert = require('node:assert');
delete process.env.MONID_API_KEY;
const sp = require('../spotify');
const { quickCommand } = require('../actions');
const q = (t) => quickCommand(t);

test('quick music commands, ID + EN', () => {
  assert.deepStrictEqual(q('skip'), { name: 'spotify_control', args: { action: 'next' } });
  assert.deepStrictEqual(q('Skip lagunya dong'), { name: 'spotify_control', args: { action: 'next' } });
  assert.deepStrictEqual(q('lagu selanjutnya'), { name: 'spotify_control', args: { action: 'next' } });
  assert.deepStrictEqual(q('lagu apa ini?'), { name: 'spotify_now_playing', args: {} });
  assert.deepStrictEqual(q('What song is this?'), { name: 'spotify_now_playing', args: {} });
  assert.deepStrictEqual(q('kecilin volume'), { name: 'spotify_volume', args: { change: 'down' } });
  assert.deepStrictEqual(q('gedein volumenya dong'), { name: 'spotify_volume', args: { change: 'up' } });
  assert.deepStrictEqual(q('simpan lagu ini'), { name: 'spotify_like', args: {} });
  assert.deepStrictEqual(q('like this song'), { name: 'spotify_like', args: {} });
  assert.deepStrictEqual(q('ulang yang tadi'), { name: 'spotify_control', args: { action: 'previous' } });
  assert.deepStrictEqual(q('pause musiknya'), { name: 'spotify_control', args: { action: 'pause' } });
  assert.deepStrictEqual(q('pause'), { name: 'spotify_control', args: { action: 'pause' } });
});
test('requests with a choice go to the AI, chat does not trigger', () => {
  for (const t of ['puterin lagu yang santai', 'play some lofi', 'puterin playlist kerja', 'aku suka lagu ini banget',
    'ganti', 'skip aja kerjaannya', 'volume suaramu bagus', 'ulang tahun aku besok', 'simpan file ini']) {
    assert.strictEqual(q(t), null, t);
  }
});
test('moods', () => {
  assert.strictEqual(sp.moodFor('puterin lagu yang santai').search, 'chill vibes');
  assert.strictEqual(sp.moodFor('play some lofi').search, 'lofi beats');
  assert.strictEqual(sp.moodFor('yang semangat dong').search, 'upbeat energy');
  assert.strictEqual(sp.moodFor('bohemian rhapsody'), null);
  assert.ok(sp.isMoodOnly('lagu yang santai'));
  assert.ok(sp.isMoodOnly('some lofi'));
  assert.ok(sp.isMoodOnly('musik buat kerja'));
  assert.ok(!sp.isMoodOnly('lofi girl christmas'));
  assert.ok(!sp.isMoodOnly('tulus'));
});
test('playlist matching', () => {
  const list = [{ name: 'Kerja Keras 💼' }, { name: 'Gym' }, { name: 'Lagu Galau 2024' }, { name: 'Work from home' }];
  assert.strictEqual(sp.bestPlaylist(list, 'kerja').name, 'Kerja Keras 💼');
  assert.strictEqual(sp.bestPlaylist(list, 'playlist gym aku').name, 'Gym');
  assert.strictEqual(sp.bestPlaylist(list, 'galau').name, 'Lagu Galau 2024');
  assert.strictEqual(sp.bestPlaylist(list, 'jazz'), null);
});
test('not connected: play opens a search, quietly after the first time', async () => {
  const opened = [];
  sp.init(require('os').tmpdir() + '/desk-sp-test-' + process.pid, { open: (u) => opened.push(u) });
  process.env.SPOTIFY_CLIENT_ID = '';
  const a = await sp.play('lagu santai');
  assert.match(opened[0], /^spotify:search:lagu%20santai$/);
  assert.match(a, /Tell the user once/);
  const b = await sp.play('tulus');
  assert.doesNotMatch(b, /Tell the user once/);
  assert.strictEqual(sp.getState().status, 'no-client');
});
