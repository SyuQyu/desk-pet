// Self-tests and measurements switched on by environment variables (see README):
// PET_SELFTEST, PET_SELFTEST_SETTINGS, PET_SELFTEST_CLIP*, PET_METRICS and friends. Called once the app is ready.
const { app, clipboard, ClipboardItem, globalShortcut } = require('electron');
const fs = require('fs');
const focus = require('../focus');
const wa = require('../whatsapp');
const clipboardHelper = require('../clipboard');
const { sleep } = require('../util');
const { config, CLIP_HOTKEY, ui } = require('./context');
const { openSettings } = require('./windows');
const { actionCtx, clipMenu } = require('./chat');
const { waStart, waIncoming } = require('./connectors');

// PET_SELFTEST_SETTINGS=out.png : snapshot the settings window and quit.
function settingsSnapshot() {
  openSettings();
  if (process.env.PET_SELFTEST_WA) waStart();
  const { settingsWin } = ui;
  settingsWin.webContents.on('console-message', (e) => console.log('[settings]', e.level, e.message));
  setTimeout(async () => {
    const run = (js) => settingsWin.webContents.executeJavaScript(js);
    if (process.env.PET_SELFTEST_WA) await run("tabs.jump('connections', document.getElementById('waStatus').closest('.row'))");
    // PET_SELFTEST_JS="…" : run this in the settings page first (click a button, open a tab).
    if (process.env.PET_SELFTEST_JS) { await run(process.env.PET_SELFTEST_JS); await sleep(600); }
    const img = await settingsWin.webContents.capturePage();
    fs.writeFileSync(process.env.PET_SELFTEST_SETTINGS, img.toPNG());
    // PET_SELFTEST_TABS=1 : also snapshot every tab, as out-<tab>.png next to out.png.
    if (process.env.PET_SELFTEST_TABS) {
      for (const t of await run("[...document.querySelectorAll('[role=tab]')].map((t) => t.dataset.tab)")) {
        await run(`tabs.show('${t}')`); await sleep(300);
        fs.writeFileSync(process.env.PET_SELFTEST_SETTINGS.replace(/\.png$/i, `-${t}.png`), (await settingsWin.webContents.capturePage()).toPNG());
      }
    }
    console.log('settings snapshot saved', JSON.stringify({ ...wa.getState(), qr: !!wa.getState().qr })); await wa.stop(); app.quit();
  }, Number(process.env.PET_SELFTEST_MS || 3000));
}

// PET_METRICS=out.csv : every second, write each process's CPU % (app.getAppMetrics) for perf work.
// PET_METRICS_HIDE=ms : hide the pet window that long after start (the "hidden via tray" case).
function metrics() {
  const out = fs.createWriteStream(process.env.PET_METRICS);
  out.write('t,type,pid,cpu\n');
  const t0 = Date.now();
  setInterval(() => {
    for (const m of app.getAppMetrics()) out.write(`${((Date.now() - t0) / 1000).toFixed(1)},${m.type}${m.serviceName ? `:${m.serviceName}` : ''},${m.pid},${m.cpu.percentCPUUsage.toFixed(2)}\n`);
  }, 1000);
  if (process.env.PET_METRICS_HIDE) setTimeout(() => ui.win.hide(), Number(process.env.PET_METRICS_HIDE));
}

// PET_SELFTEST_CLIP="text" : put this text on the clipboard for the test (what was there is put back at
// quit); PET_SELFTEST_CLIP_MENU=ms opens the hotkey menu after that long (or press the real hotkey);
// PET_SELFTEST_CLIP_PICK=translate|summarize|explain|fix clicks that button 1.5 s after the menu shows.
function clipboardTest() {
  const { win } = ui;
  // What the user had (text, html, rtf, picture) is kept in memory and written back before quitting.
  const KEEP = ['text/plain', 'text/html', 'text/rtf', 'image/png'];
  const saved = clipboard.read().then(async (items) => {
    const out = {};
    for (const it of items) for (const t of it.types) if (KEEP.includes(t) && !out[t]) out[t] = await it.getType(t).catch(() => null);
    return out;
  }).catch(() => ({}));
  saved.then(() => clipboard.writeText(process.env.PET_SELFTEST_CLIP.replace(/\\n/g, '\n')));
  let restored = false;
  app.on('will-quit', (ev) => {
    if (restored) return;
    ev.preventDefault();
    (async () => {
      // The clipboard is shared with every other app: if something else copied meanwhile, it is
      // neither printed nor touched.
      const now = await clipboard.readText().catch(() => '');
      const test = process.env.PET_SELFTEST_CLIP.replace(/\\n/g, '\n');
      if (now === clipboardHelper.lastWritten()) console.log('[selftest] clipboard at the end (hers):', JSON.stringify(now.slice(0, 400)), `(${now.length} chars)`);
      else if (now === test) console.log('[selftest] clipboard at the end: the test text, unchanged');
      else { console.log('[selftest] clipboard changed by another app meanwhile: not shown, not put back'); return; }
      const back = Object.fromEntries(Object.entries(await saved).filter(([, v]) => v));
      clipboard.clear();
      if (Object.keys(back).length) await clipboard.write([new ClipboardItem(back)]).catch((e) => console.error('[selftest] restore', e.message));
      console.log('[selftest] clipboard put back:', Object.keys(back).join(', ') || 'empty');
    })().finally(() => { restored = true; app.quit(); });
  });
  const pick = process.env.PET_SELFTEST_CLIP_PICK;
  const open = () => {
    clipMenu(); console.log('[selftest] clip menu opened');
    if (pick) setTimeout(() => win.webContents.executeJavaScript(`document.querySelector('#pick [data-act="${pick}"]').click()`), 1500);
  };
  if (pick) { globalShortcut.unregister(CLIP_HOTKEY); globalShortcut.register(CLIP_HOTKEY, open); }
  if (process.env.PET_SELFTEST_CLIP_MENU) win.webContents.once('did-finish-load', () => setTimeout(open, Number(process.env.PET_SELFTEST_CLIP_MENU)));
}

// PET_SELFTEST=out.png : snapshot the window, print renderer logs, quit.
// PET_SELFTEST_CHAT="hi" : also send one chat message first.
function petSnapshot() {
  const { win } = ui;
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message));
  win.webContents.once('did-finish-load', () => {
    if (process.env.PET_SELFTEST_FOCUS) setTimeout(() => console.log('[selftest]', focus.start(Number(process.env.PET_SELFTEST_FOCUS))), 1500);
    if (process.env.PET_SELFTEST_WA_FAKE) { // fake incoming WhatsApp messages "name:text|name:text"
      process.env.PET_SELFTEST_WA_FAKE.split('|').forEach((x, i) => setTimeout(() => {
        const [name, text] = x.split(':'); console.log('[selftest] fake WA from', name, focus.shouldHold(name) ? '(held)' : '(through)');
        waIncoming({ chatId: `fake-${name}`, name, text, isGroup: false });
      }, 3000 + i * 500));
    }
    // PET_SELFTEST_ACT=tv | bed | bed:sleep | peek:left|right|top|window | sit_window | glitch | stop,
    // several with "," (PET_SELFTEST_ACT_EVERY ms apart): asks her like the pet_activity tool does and logs her answer.
    if (process.env.PET_SELFTEST_ACT) {
      const every = Number(process.env.PET_SELFTEST_ACT_EVERY || 4000);
      process.env.PET_SELFTEST_ACT.split(',').forEach((a, i) => setTimeout(() => {
        const [kind, arg] = a.trim().split(':');
        const opts = kind === 'bed' && arg === 'sleep' ? { sleep: true } : kind === 'outfit' ? { outfit: arg } : arg ? { where: arg } : {};
        const name = { tv: 'watch_tv' }[kind] || kind;
        require('./activities').petActivity(name, opts).then((r) => console.log('[selftest] activity', a, '->', r));
      }, 2500 + i * every));
    }
    // PET_SELFTEST_FRIEND=tv : the other character comes over, then she does that; <out>-friend.png shows them.
    if (process.env.PET_SELFTEST_FRIEND) {
      const f = require('./friend'), kind = process.env.PET_SELFTEST_FRIEND;
      if (process.env.PET_SELFTEST_ARRIVE === 'walk') win.setPosition(1250, win.getBounds().y); // near enough to the right edge
      setTimeout(() => console.log('[selftest] friend', f.visit()), kind === 'arrive' ? 5000 : 500); // arriving: when the pet herself is done loading
      if (kind === 'arrive') { // PET_SELFTEST_ARRIVE=walk|glitch : pictures of the coming in, <out>-arrive-NN.png, with where the window is
        (async () => { while (!f.here() || f.at() === null || !f.shown()) await sleep(10); const t0 = Date.now(); for (let i = 0; i < Number(process.env.PET_SELFTEST_SHOTS || 24); i++) { const p = await f.picture(); console.log('[selftest] shot', i, Date.now() - t0, 'ms at x', f.at(), 'pet at', win.getBounds().x); fs.writeFileSync(process.env.PET_SELFTEST.replace(/\.png$/i, `-arrive-${String(i).padStart(2, '0')}.png`), p); await sleep(Number(process.env.PET_SELFTEST_SHOT_MS || 20)); } })().catch((e) => console.log('[selftest] arrive', e.message));
      } else if (kind === 'bye') { setTimeout(() => console.log('[selftest]', f.leave()), 11000); setTimeout(() => console.log('[selftest] friend still here:', f.here()), 22000); }
      else if (kind === 'move') setTimeout(() => { const b = win.getBounds(); win.setPosition(b.x - 330, b.y); setTimeout(() => console.log('[selftest] friend followed: pet at', win.getBounds().x, 'friend at', f.at()), 5500); }, 9000);
      else if (kind !== '1') setTimeout(() => require('./activities').petActivity({ tv: 'watch_tv' }[kind] || kind, {}).then((r) => console.log('[selftest] activity', kind, '->', r)), Number(process.env.PET_SELFTEST_FRIEND_MS || 9000));
    }
    if (process.env.PET_SELFTEST_CHAT) {
      const t = process.env.PET_SELFTEST_CHAT;
      // "!confirm question" shows the Yes/No bubble instead of chatting.
      if (t.startsWith('!confirm ')) setTimeout(() => actionCtx.confirm(t.slice(9)).then((y) => console.log('[selftest] confirm ->', y)), 1500);
      else setTimeout(() => win.webContents.send('selftest-chat', t), Number(process.env.PET_SELFTEST_CHAT_MS || 1500)); // CHAT_MS: time to click another window first
    }
    // PET_SELFTEST_MEET=20 : record that many seconds (PET_SELFTEST_PIECE=8: in pieces of 8 s), print what was heard,
    // delete it. Start Electron with --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=x.wav to
    // keep the real microphone out of it. Nothing is sent to Groq when the PC itself was playing something (PET_SELFTEST_MIC=1 leaves the PC's sound out).
    if (process.env.PET_SELFTEST_MEET) setTimeout(async () => {
      const m = require('./meeting');
      console.log('[selftest] meeting', await m.meeting('start', 'Tes'));
      await sleep(Number(process.env.PET_SELFTEST_MEET) * 1000);
      console.log('[selftest] meeting', await m.meeting('stop'));
    }, 3000);
    // PET_SELFTEST_NUDGE=games|lateNight|stretch : run one habits sample on a faked clock/foreground (habits.js).
    if (process.env.PET_SELFTEST_NUDGE) setTimeout(() => require('../scripts/habits-demo').run(process.env.PET_SELFTEST_NUDGE, {
      say: (text) => win.webContents.send('nudge', text), character: () => config.character,
    }).then((r) => console.log('[selftest] nudge ->', JSON.stringify(r))), 1500);
  });
  // PET_SELFTEST_FRAMES=n : n snapshots, PET_SELFTEST_EVERY ms apart (out-0.png, out-1.png ...).
  const frames = Number(process.env.PET_SELFTEST_FRAMES || 1), every = Number(process.env.PET_SELFTEST_EVERY || 400);
  setTimeout(async () => {
    for (let i = 0; i < frames; i++) {
      const img = await win.webContents.capturePage();
      const other = process.env.PET_SELFTEST_FRIEND && await require('./friend').picture();
      if (other) fs.writeFileSync(process.env.PET_SELFTEST.replace(/\.png$/i, '-friend.png'), other);
      const out = frames > 1 ? process.env.PET_SELFTEST.replace(/\.png$/i, `-${i}.png`) : process.env.PET_SELFTEST;
      fs.writeFileSync(out, img.toPNG());
      if (i < frames - 1) await sleep(every);
    }
    console.log('snapshot saved', frames);
    app.quit();
  }, Number(process.env.PET_SELFTEST_MS || 4000));
}

function runSelftests() {
  if (process.env.PET_SELFTEST_SETTINGS) settingsSnapshot();
  if (process.env.PET_METRICS) metrics();
  if (process.env.PET_SELFTEST && process.env.PET_SELFTEST_CLIP !== undefined) clipboardTest();
  if (process.env.PET_SELFTEST) petSnapshot();
}

module.exports = { runSelftests };
