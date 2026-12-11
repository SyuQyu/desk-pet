// Voice IPC: text-to-speech and speech-to-text (voice.js), and the offline wake-word spotter
// (sherpa-onnx in a utility process, kws-worker.js).
const { app, ipcMain, utilityProcess } = require('electron');
const path = require('path');
const fs = require('fs');
const voice = require('../voice');
const { APP_DIR, SELFTEST, ui } = require('./context');

// context: the text around this piece (the user's message, earlier sentences), so a short sentence
// like "Hmph." still gets the voice of the language the reply is in.
ipcMain.handle('tts', async (_e, text, lang, context) => {
  const t0 = Date.now();
  const r = await voice.tts(text, lang || (context ? voice.detectLang(`${context} ${text}`) : undefined));
  if (SELFTEST) console.log('[tts]', r.voice, `${Date.now() - t0}ms`, `${text.length} chars`);
  return { audio: r.audio.buffer.slice(r.audio.byteOffset, r.audio.byteOffset + r.audio.length), lang: r.lang };
});
ipcMain.handle('stt', async (_e, buf, mime, hint) => {
  try { return await voice.stt(Buffer.from(buf), mime, hint); }
  catch (err) { return { error: err.code || err.message }; }
});

// ---------- offline wake word ----------
let kwsProc = null, kwsReady = null, kwsEndId = 0;
const kwsEnds = new Map();
function kwsStop() {
  if (kwsProc) kwsProc.kill();
  kwsProc = null; kwsReady = null;
  for (const res of kwsEnds.values()) res([]);
  kwsEnds.clear();
}
ipcMain.handle('kws-start', (_e, names, opts = {}) => {
  if (!kwsProc) {
    kwsProc = utilityProcess.fork(path.join(APP_DIR, 'kws-worker.js'), [], { serviceName: 'Desk Pet wake word', stdio: 'inherit' });
    kwsProc.on('message', (m) => {
      if (m.type === 'hit' && ui.win && !ui.win.isDestroyed()) ui.win.webContents.send('kws-hit', m.name);
      else if (m.type === 'end') { kwsEnds.get(m.id)?.(m.hits); kwsEnds.delete(m.id); }
      else if (m.type === 'ready' || m.type === 'error') { kwsReady?.(m); kwsReady = null; }
    });
    kwsProc.on('exit', (code) => { if (kwsProc) console.error('[kws] worker exited', code); kwsProc = null; });
  }
  return new Promise((resolve) => {
    kwsReady = resolve;
    kwsProc.postMessage({ type: 'init', names, threshold: opts.threshold, boost: opts.boost });
    setTimeout(() => { if (kwsReady === resolve) { kwsReady = null; resolve({ type: 'error', message: 'timeout' }); } }, 15000);
  });
});
ipcMain.on('kws-audio', (_e, samples) => kwsProc?.postMessage({ type: 'audio', samples }));
ipcMain.handle('kws-end', () => new Promise((resolve) => {
  if (!kwsProc) return resolve([]);
  const id = ++kwsEndId;
  kwsEnds.set(id, resolve);
  kwsProc.postMessage({ type: 'end', id });
}));
ipcMain.on('kws-stop', kwsStop);
app.on('will-quit', kwsStop);
// PET_SELFTEST_WAKE="a.wav;b.wav": play 16 kHz mono WAVs into the wake word instead of the microphone.
ipcMain.handle('selftest-wake-audio', () => (process.env.PET_SELFTEST_WAKE || '').split(';').filter(Boolean).map((f) => {
  const b = fs.readFileSync(f);
  let p = 12;
  while (p < b.length && b.toString('ascii', p, p + 4) !== 'data') p += 8 + b.readUInt32LE(p + 4);
  const pcm = new Int16Array(b.buffer.slice(b.byteOffset + p + 8, b.byteOffset + p + 8 + (b.readUInt32LE(p + 4) & ~1)));
  return { file: path.basename(f), samples: Float32Array.from(pcm, (v) => v / 32768) };
}));
