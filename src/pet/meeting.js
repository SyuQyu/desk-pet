/**
 * Recording a meeting (asked for with a Yes, main/meeting.js): the microphone and the PC's sound mixed into one
 * small mono recording, handed to main.js in pieces of five minutes, with how loud each side was, so the minutes
 * can tell the user from the others. The red mark shows as long as anything is recorded; a click on it stops.
 */
import { S } from './state.js';
import { micStream } from './listen.js';
import { utter } from './speech.js';

const PIECE_S = 300, QUIET_S = 15 * 60, LONGEST_S = 4 * 3600, STEP_MS = 250, HEARD = 0.012;
const mark = document.getElementById('rec'), time = document.getElementById('rec-time');
let run = null;

function level(an, buf) {
  an.getFloatTimeDomainData(buf);
  let sum = 0;
  for (const v of buf) sum += v * v;
  return Math.sqrt(sum / buf.length);
}
// One piece: its own complete file, so each can be turned into text by itself.
function piece(r) {
  const p = { start: (performance.now() - r.t0) / 1000, levels: [], loud: 0, chunks: [] };
  const rec = new MediaRecorder(r.out.stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 32000 });
  rec.ondataavailable = (e) => { if (e.data.size) p.chunks.push(e.data); };
  p.ended = new Promise((done) => {
    rec.onstop = async () => {
      const seconds = (performance.now() - r.t0) / 1000 - p.start;
      const audio = await new Blob(p.chunks, { type: 'audio/webm' }).arrayBuffer();
      window.pet.meetingPart(r.id, { start: p.start, seconds, levels: p.levels, loud: p.loud * (STEP_MS / 1000) > 1.5, system: r.system }, audio);
      done();
    };
  });
  p.stop = () => { if (rec.state !== 'inactive') rec.stop(); return p.ended; };
  rec.start(5000);
  return p;
}

async function start(id, pieceS) {
  if (run) return { error: 'already recording' };
  let mic = null, screen = null;
  try { mic = await micStream(); } catch {}
  try {
    screen = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
    for (const t of screen.getVideoTracks()) { t.stop(); screen.removeTrack(t); } // only the sound is wanted
    if (!screen.getAudioTracks().length) screen = null;
  } catch (e) { console.log('[meeting] no PC sound:', e.message); screen = null; }
  if (!mic && !screen) return { error: 'no microphone and no PC sound' };
  const ctx = new AudioContext(), out = ctx.createMediaStreamDestination();
  out.channelCount = 1;
  await ctx.resume();
  const listenTo = (stream) => {
    const src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser();
    an.fftSize = 2048; src.connect(an); src.connect(out);
    return an;
  };
  const r = run = { id, ctx, out, system: !!screen, streams: [mic, screen].filter(Boolean), t0: performance.now(), heardAt: performance.now() };
  const micAn = mic && listenTo(mic), pcAn = screen && listenTo(screen), buf = new Float32Array(2048);
  r.now = piece(r);
  utter?.mute(); S.meeting = true; // she only writes while it records, or she would be in the minutes
  mark.classList.add('on');
  r.timer = setInterval(() => {
    const t = performance.now(), s = (t - r.t0) / 1000, a = micAn ? level(micAn, buf) : 0, b = pcAn ? level(pcAn, buf) : 0;
    r.now.levels.push([+(s - r.now.start).toFixed(2), +a.toFixed(3), +b.toFixed(3)]);
    if (Math.max(a, b) > HEARD) { r.now.loud++; r.heardAt = t; }
    const m = Math.floor(s / 60);
    time.textContent = `${m}:${String(Math.floor(s) % 60).padStart(2, '0')}`;
    if (s - r.now.start >= (pieceS || PIECE_S)) { const old = r.now; r.now = piece(r); old.stop(); } // the next one starts before the old one ends
    if (t - r.heardAt > QUIET_S * 1000) { r.heardAt = Infinity; window.pet.meetingEnd('quiet'); } else if (s > LONGEST_S && !r.asked) { r.asked = true; window.pet.meetingEnd('long'); }
  }, STEP_MS);
  return { system: r.system, mic: !!mic };
}
async function stop() {
  const r = run;
  if (!r) return;
  run = null; clearInterval(r.timer);
  await r.now.stop();
  for (const s of r.streams) for (const t of s.getTracks()) t.stop();
  await r.ctx.close().catch(() => {});
  S.meeting = false; mark.classList.remove('on');
}
mark.addEventListener('click', () => window.pet.meetingEnd('click'));
window.meeting = { start, stop };
