// Recording a meeting on this PC (the meeting_record tool, meetings.js). The pet's window records the microphone and
// the PC's sound together (src/pet/meeting.js) and hands over a piece every few minutes; each piece is turned into
// text at once and its sound deleted. At the end the words go to the server, which writes the minutes; without a
// server that happens here. While it records, a red mark with the time shows next to her: click it to stop.
const { ipcMain, session, desktopCapturer } = require('electron');
const fs = require('fs');
const path = require('path');
const voice = require('../voice');
const meetings = require('../meetings');
const { USER_DIR, ui } = require('./context');

const DIR = path.join(USER_DIR, 'data', 'meeting');
const stateFile = (id) => path.join(DIR, id, 'state.json');
let now = null; // { id, title, at, parts, lines, missing, stopping, ended }
let arming = false; // only while a recording is being started may the page ask for the PC's sound
let work = Promise.resolve();
const live = () => ui.win && !ui.win.isDestroyed();
const say = (text) => { if (live()) ui.win.webContents.send('wa-say', text); };
const tray = () => { if (ui.tray) require('./tray').buildTrayMenu(); };
const save = (m) => { fs.mkdirSync(path.join(DIR, m.id), { recursive: true }); fs.writeFileSync(stateFile(m.id), JSON.stringify(m)); };

// The PC's own sound: Chromium only gives it together with a picture of the screen, which is dropped at once in the page.
function allowSound() {
  session.defaultSession.setDisplayMediaRequestHandler((_req, cb) => {
    if (!arming) return cb({});
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } })
      .then((s) => cb(s[0] ? { video: s[0], audio: 'loopback' } : {}), () => cb({}));
  });
}
const mayCapture = () => arming;

async function start(title) {
  if (now) return `Already recording${now.title ? ` "${now.title}"` : ''}, ${Math.round((Date.now() - now.at) / 60000)} min so far.`;
  if (!process.env.GROQ_API_KEY) return 'Failed: turning speech into text needs the Groq key (Settings → Voice).';
  if (!live()) return 'Failed: the pet\'s window isn\'t there.';
  const m = { id: `m${Date.now().toString(36)}`, title: title || '', at: Date.now(), parts: [], lines: [], missing: 0 };
  arming = !process.env.PET_SELFTEST_MIC; now = m;
  let r;
  try { r = await ui.win.webContents.executeJavaScript(`window.meeting.start(${JSON.stringify(m.id)}, ${Number(process.env.PET_SELFTEST_PIECE) || 0})`, true); } // true = as if clicked, which capturing sound asks for
  catch (e) { r = { error: e.message }; } finally { arming = false; }
  if (r?.error) { now = null; return `Failed: recording didn't start (${r.error}).`; }
  save(m);
  if (!ui.win.isVisible()) ui.win.showInactive(); // never without the mark in sight
  ui.win.webContents.once('did-finish-load', () => { if (now === m) stop('Jendelaku kebuka ulang, jadi rekamannya berhenti di sini.'); });
  tray();
  console.log('[meeting] recording', m.id, r.system ? 'mic + PC sound' : 'mic only');
  return `Recording since now: ${r.system ? 'their microphone and the PC\'s sound' : 'only the microphone, the PC\'s sound could not be recorded (tell them: people on the call are only heard through the speakers)'}. The red mark next to you shows it; a click on it stops. When they say it's over, call stop; the minutes come to Discord.`;
}
async function stop(why) {
  const m = now;
  if (!m) return 'Failed: nothing is being recorded.';
  if (m.stopping) return 'Already finishing it.';
  m.stopping = true;
  if (live()) await ui.win.webContents.executeJavaScript('window.meeting.stop()').catch((e) => console.error('[meeting] stop', e.message));
  m.ended = Date.now(); now = null; save(m); tray();
  work = work.then(() => complete(m)).catch((e) => console.error('[meeting]', e.message));
  const min = Math.max(1, Math.round((m.ended - m.at) / 60000));
  if (why) say(why);
  return `Stopped after ${min} min. The minutes are being written and come to ${require('./relay-client').configured() ? 'Discord' : 'this PC'} in a few minutes.`;
}
const status = () => (now ? `Recording${now.title ? ` "${now.title}"` : ''} for ${Math.round((Date.now() - now.at) / 60000)} min.` : 'Not recording.');

// ---------- pieces of sound -> text ----------
// levels: [[seconds, mic, pc], ...]. Who was louder while a sentence was said: the user (mic) or the call (PC sound).
function whoSaid(levels, from, to) {
  let mic = 0, pc = 0;
  for (const [t, a, b] of levels) if (t >= from - 0.3 && t <= to + 0.3) { mic += a; pc += b; }
  if (pc < 0.02 && mic < 0.02) return '';
  return pc > mic * 0.5 ? 'them' : 'me'; // speakers are heard by the mic too, so the PC's sound wins
}
async function listen(m, p) {
  if (process.env.PET_SELFTEST_MEET) { console.log('[selftest] part', JSON.stringify({ ...p, levels: p.levels?.length, mic: Math.max(...p.levels.map((l) => l[1])), pc: Math.max(...p.levels.map((l) => l[2])) })); if (p.levels.some((l) => l[2] > 0.002)) p.loud = false; }
  const f = path.join(DIR, m.id, p.file);
  if (p.done || !fs.existsSync(f)) return;
  if (p.loud === false) { p.done = true; fs.rmSync(f, { force: true }); return; } // nobody spoke
  try {
    const r = await voice.hear(fs.readFileSync(f), 'audio/webm', m.title);
    for (const s of r.segments) m.lines.push({ s: Math.round(p.start + s.start), who: p.system ? whoSaid(p.levels, s.start, s.end) : '', text: s.text });
    m.lines.sort((a, b) => a.s - b.s);
    p.done = true; delete p.levels;
    fs.rmSync(f, { force: true });
  } catch (e) { p.tries = (p.tries || 0) + 1; console.error('[meeting] part', p.file, e.message); }
  save(m);
}
ipcMain.on('meeting-part', (e, id, part, audio) => {
  if (!live() || e.sender !== ui.win.webContents || !now || now.id !== id) return;
  const m = now, p = { file: `${String(m.parts.length + 1).padStart(3, '0')}.webm`, start: Number(part.start) || 0, seconds: Number(part.seconds) || 0, loud: !!part.loud, system: !!part.system, levels: part.levels || [] };
  fs.mkdirSync(path.join(DIR, m.id), { recursive: true });
  fs.writeFileSync(path.join(DIR, m.id, p.file), Buffer.from(audio));
  m.parts.push(p); save(m);
  work = work.then(() => listen(m, p)).catch((err) => console.error('[meeting]', err.message));
});
ipcMain.on('meeting-end', (e, why) => {
  if (!live() || e.sender !== ui.win.webContents || !now) return;
  stop(why === 'quiet' ? 'Udah 15 menit gak ada suara, jadi rekaman meeting-nya aku stop ya.' : why === 'long' ? 'Rekamannya udah 4 jam, aku stop di sini ya.' : 'Oke, rekamannya aku stop. Notulennya nyusul.');
});

// Everything heard: the failed pieces get two more tries, then the words go to the server (or are worked on here).
async function complete(m) {
  if (process.env.PET_SELFTEST_MEET) { console.log('[selftest] heard\n' + meetings.transcriptOf(m.lines)); remove(m.id); return; }
  for (let i = 0; i < 2 && m.parts.some((p) => !p.done); i++) {
    await new Promise((r) => setTimeout(r, 20000 * (i + 1)));
    for (const p of m.parts.filter((x) => !x.done)) await listen(m, p);
  }
  m.missing = Math.round(m.parts.filter((p) => !p.done).reduce((n, p) => n + p.seconds, 0) / 60);
  m.ready = true; save(m);
  await deliver(m);
}
async function deliver(m) {
  const relay = require('./relay-client');
  const msg = { id: m.id, title: m.title, at: m.at, minutes: Math.max(1, Math.round((m.ended - m.at) / 60000)), lines: m.lines, missing: m.missing };
  if (relay.configured()) { if (!relay.sendMeeting(msg)) console.log('[meeting] server not connected, sent later'); return; }
  await meetings.finish(msg, {
    log: console.log, think: require('../brain').think,
    dm: async (text) => { const f = path.join(DIR, `${m.id}.md`); fs.writeFileSync(f, text.replace(/\*\*/g, '')); say('Notulennya udah jadi, aku bukain ya.'); require('electron').shell.openPath(f); },
    dmFile: async (_t, buf, name) => { fs.writeFileSync(path.join(DIR, name), buf); },
  });
  remove(m.id);
}
function remove(id) { if (/^m[a-z0-9]+$/.test(String(id))) fs.rmSync(path.join(DIR, id), { recursive: true, force: true }); }

// After a restart (or when the server is back): recordings that were cut off or not sent yet are finished.
function resume() {
  let ids = [];
  try { ids = fs.readdirSync(DIR).filter((d) => /^m[a-z0-9]+$/.test(d)); } catch { return; }
  for (const id of ids) {
    if (now?.id === id) continue;
    let m;
    try { m = JSON.parse(fs.readFileSync(stateFile(id), 'utf8')); } catch { continue; }
    if (m.ready) deliver(m).catch((e) => console.error('[meeting]', e.message));
    else if (!m.ended) { // the app closed in the middle of it
      const last = m.parts.at(-1);
      if (!last) { remove(id); continue; }
      m.ended = m.at + (last.start + last.seconds) * 1000; save(m);
      work = work.then(async () => { for (const p of m.parts) await listen(m, p); await complete(m); }).catch((e) => console.error('[meeting]', e.message));
    }
  }
}

const meeting = (action, title) => (action === 'start' ? start(title) : action === 'stop' ? stop() : status());
module.exports = { meeting, allowSound, mayCapture, resume, remove, whoSaid, recording: () => !!now, trayItem: () => (now ? { label: 'Stop recording the meeting', click: () => stop('Oke, rekamannya aku stop. Notulennya nyusul.') } : null) };
