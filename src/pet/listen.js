/**
 * Listening: the mic button / voice hotkey (record until silence, transcribe with Groq, send),
 * and the always-on wake word that waits for her name.
 */
import { cfg, $ } from './config.js';
import { wait } from './util.js';
import { S, setMode, setEmotion } from './state.js';
import { say, showDots, showListening } from './bubble.js';
import { speak, ensureAudio, mutedUntil } from './speech.js';
import { hopInPlace } from './loop.js';
import { openChat, send, stopSpeech, inputEl } from './chat.js';
import { lineIdx } from './pointer.js';
import { afterName as wakeAfterName, isStop } from '../wake.js';

const micEl = $('chat-mic'), meterBars = [...$('meter').children];

// ---------- wake word: always listening for her name, quiet otherwise ----------
// Speech segments are cut out locally (level detector with a short pre-roll). Only segments with her
// name in them are transcribed (see WAKE_LOCAL below); everything else is dropped.
const WAKE = cfg.wake || {};
// The mic picked in Settings (saved by name, since device ids change), or the Windows default.
export async function micStream(extra) {
  const audio = { echoCancellation: true, noiseSuppression: true, ...extra };
  if (cfg.mic) {
    const dev = (await navigator.mediaDevices.enumerateDevices())
      .find((d) => d.kind === 'audioinput' && d.label === cfg.mic);
    if (dev) audio.deviceId = { exact: dev.deviceId };
    else console.error('[mic] not found, using the default:', cfg.mic);
  }
  return navigator.mediaDevices.getUserMedia({ audio });
}
/** No unprompted greetings while she waits to be called. */
export const QUIET = WAKE.enabled !== false;
const WAKE_NAMES = (cfg.wakeNames?.length ? cfg.wakeNames : [cfg.name]).map((n) => n.toLowerCase());
const afterName = (text) => wakeAfterName(text, WAKE_NAMES);
function wavFromFloat(samples, rate) {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, rate, true); out.setUint32(28, rate * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  str(36, 'data'); out.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) out.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 0x7fff, true);
  return out.buffer;
}
// Two ways to hear her name (Settings → Listening):
//  "local" (default): an offline keyword spotter (sherpa-onnx, kws-worker.js) checks each speech
//    segment on this PC; only segments where it heard a name go to Groq, to read the command.
//  "cloud": every speech segment goes to Groq and the transcript is searched for her name.
const WAKE_LOCAL = (WAKE.engine || 'local') !== 'cloud';
const wakeStats = { segments: 0, localHits: 0, groq: 0 };
let convoCtl = null; // the voice conversation, for the mic button
let wakePaused = false; // "matiin voice command": the mic stays open but nothing is heard or sent
// Turned on or off by voice_control (actions.js) or Settings, without a restart.
window.pet.onSetWake?.((on) => {
  wakePaused = !on; WAKE.enabled = on;
  console.log('[wake]', on ? 'on' : 'off (asked)');
  if (on) startWake();
});
let wakeOn = false, wakeLang = cfg.languages?.includes('id') ? 'id' : 'en';
export async function startWake() {
  if (wakeOn || WAKE.enabled === false || !cfg.hasKeys?.groq) return;
  wakeOn = true;
  let local = WAKE_LOCAL;
  if (local) {
    const names = [...WAKE_NAMES, ...(cfg.wakeSounds || []).map((n) => n.toLowerCase())];
    const r = await window.pet.kwsStart(names, { threshold: WAKE.kwsThreshold, boost: WAKE.kwsBoost })
      .catch((err) => ({ type: 'error', message: String(err) }));
    if (r.type === 'ready') console.log('[wake] on this PC, listening for:', r.keywords.replace(/\n/g, ' | '));
    else { console.error('[wake] offline detector failed, falling back to Groq:', r.message); local = false; }
  } else window.pet.kwsStop();
  // She looks up the moment the detector hears her name, before the command is transcribed.
  if (local) window.pet.onKwsHit(() => { if (!S.speaking && !S.busy) { setEmotion('surprised', 1.5); hopInPlace(); } });

  // PET_SELFTEST_WAKE: play WAV files through the same path instead of the microphone.
  const test = cfg.selftestWake ? await window.pet.selftestWakeAudio() : null;
  let stream = null;
  if (!test) {
    try { stream = await micStream({ autoGainControl: true }); }
    catch { console.error('[wake] no microphone'); wakeOn = false; return; }
  }
  const RATE = 16000, PRE = Math.round(RATE * 0.5), MAX = RATE * 8;
  const threshold = WAKE.threshold ?? 0.03;
  let ring = [], ringLen = 0, seg = null, segLen = 0, loudFor = 0, quietFor = 0, sending = false;
  // Conversation mode: once called, every sentence is for her (no name needed) until "oke stop" /
  // "udah ngobrolnya", or CONVO_MS with nobody talking. Her own speaking and thinking count as activity.
  const CONVO_MS = (WAKE.convoSeconds ?? 20) * 1000;
  let convo = false, lastActive = 0;
  // While it's on, the mic button stays lit (the chat box opens to show it); clicking it ends the conversation.
  const setConvo = (on) => {
    convo = on;
    micEl.classList.toggle('convo', on);
    if (on && !S.chatOpen) openChat();
  };
  const inConvo = () => {
    if (convo && Date.now() - lastActive > CONVO_MS) { setConvo(false); console.log('[wake] conversation ended (quiet)'); }
    return convo;
  };
  setInterval(inConvo, 1000); // the light goes off on time, not only when someone speaks
  const endConvo = async (lang) => {
    setConvo(false);
    console.log('[wake] conversation ended (asked)');
    const line = lang === 'en' ? 'Okay. Call me if you need me.' : 'Oke. Panggil aja kalau butuh.';
    setEmotion('happy', 2);
    if (S.speak) await speak(line, lang); else say(line);
  };
  convoCtl = { active: () => convo, end: () => endConvo(wakeLang) };
  const block = (x) => {
    const blockSec = x.length / RATE;
    if (wakePaused) { if (convo) setConvo(false); seg = null; ring = []; ringLen = 0; return; }
    if (convo && (S.speaking || S.busy)) lastActive = Date.now();
    if (convo && S.busy) { seg = null; ring = []; ringLen = 0; return; } // she's thinking: wait for her answer
    // Don't listen to herself, or while the normal mic button is recording.
    if (S.speaking || S.listening || performance.now() < mutedUntil || sending) { seg = null; ring = []; ringLen = 0; return; }
    let sum = 0; for (const v of x) sum += v * v;
    const level = Math.sqrt(sum / x.length);
    if (!seg) {
      ring.push(x); ringLen += x.length;
      while (ringLen - ring[0].length > PRE) ringLen -= ring.shift().length;
      loudFor = level > threshold ? loudFor + blockSec : 0;
      if (loudFor >= 0.12) {
        seg = [...ring]; segLen = ringLen; ring = []; ringLen = 0; quietFor = 0;
        if (local) for (const c of seg) window.pet.kwsAudio(c); // the spotter only ever sees speech
      }
      return;
    }
    seg.push(x); segLen += x.length;
    if (local) window.pet.kwsAudio(x);
    quietFor = level > threshold * 0.7 ? 0 : quietFor + blockSec;
    if (quietFor > 0.7 || segLen > MAX) {
      const pcm = new Float32Array(segLen); let o = 0;
      for (const c of seg) { pcm.set(c, o); o += c.length; }
      seg = null;
      if (segLen / RATE >= 0.6) handleWake(pcm, RATE);
      else if (local) window.pet.kwsEnd(); // too short to matter: just reset the spotter
    }
  };
  const called = async (rest, lang) => {
    lastActive = Date.now(); setConvo(true);
    if (S.mode === 'sleep') setMode('idle');
    setEmotion('surprised', 2); hopInPlace();
    if (rest.split(/\s+/).filter(Boolean).length >= 2) send(rest, lang);
    else {
      const line = lang === 'id' ? 'Hm? Apa?' : 'Hm? What?';
      if (S.speak) await speak(line, lang); else say(line);
      lastActive = Date.now(); // the conversation is open: what's said next goes to her, no name needed
    }
  };
  async function handleWake(pcm, rate) {
    sending = true;
    try {
      wakeStats.segments++;
      let hits = null;
      // In a conversation: no name needed, every sentence goes to her.
      if (inConvo()) {
        if (local) await window.pet.kwsEnd();
        lastActive = Date.now();
        wakeStats.groq++;
        const r = await window.pet.stt(wavFromFloat(pcm, rate), 'audio/wav', cfg.name);
        if (r.error || !r.text) { console.error('[wake] transcription failed:', r.error || 'empty'); return; }
        if (r.lang) wakeLang = r.lang;
        const text = (afterName(r.text) ?? r.text).trim();
        console.log('[wake] in conversation:', r.text);
        if (isStop(text)) return await endConvo(r.lang || wakeLang);
        // Whisper's usual guesses for noise ("Terima kasih.", "Thank you.") and single words are dropped.
        if (text.split(/\s+/).filter(Boolean).length < 2 || /^\W*(terima kasih|thank you|thanks for watching|you)\W*$/i.test(text)) return;
        lastActive = Date.now();
        send(text, r.lang);
        return;
      }
      if (local) {
        hits = await window.pet.kwsEnd();
        if (hits.length) wakeStats.localHits++;
        console.log(hits.length ? `[wake] heard "${hits[0].name}" on this PC (${(pcm.length / rate).toFixed(1)} s)` : `[wake] no name in ${(pcm.length / rate).toFixed(1)} s of speech, dropped`);
        if (!hits.length) return;
        // Just the name ("Hana?"): nothing to transcribe, ask what she's wanted for. The segment ends
        // with 0.7 s of quiet, so less than ~0.4 s of sound after the name means there was no command.
        if (pcm.length / rate - 0.7 - hits[0].at < 0.4) return await called('', wakeLang);
      }
      wakeStats.groq++;
      const r = await window.pet.stt(wavFromFloat(pcm, rate), 'audio/wav', cfg.name);
      if (r.error || !r.text) { console.error('[wake] transcription failed:', r.error || 'empty'); return; }
      if (r.lang) wakeLang = r.lang;
      let rest = afterName(r.text);
      // The detector heard her name but the transcript spelled it some other way: if it's only a
      // word or two, treat it as the name alone. Longer, it isn't run, so a misheard name can't fire a command.
      if (rest === null && hits?.length && r.text.split(/\s+/).filter(Boolean).length <= 2) rest = '';
      console.log('[wake] transcript:', r.text, rest === null ? '(not called)' : '-> called');
      if (rest !== null) await called(rest, r.lang);
    } finally {
      sending = false;
      console.log(`[wake] speech segments ${wakeStats.segments}, ${local ? `name heard on this PC ${wakeStats.localHits}, ` : ''}sent to Groq ${wakeStats.groq}`);
    }
  }
  if (test) {
    // Real-time pace, one file after another, waiting until she's done with the last one.
    const gap = new Float32Array(RATE * 1.5);
    for (const { file, samples } of test) {
      while (S.speaking || S.busy || S.listening || sending || performance.now() < mutedUntil) await wait(200);
      console.log('[selftest] wake audio:', file);
      const all = new Float32Array(samples.length + gap.length); all.set(samples);
      for (let i = 0; i < all.length; i += 2048) { block(all.slice(i, i + 2048)); await wait(128); }
    }
    while (sending) await wait(200);
    console.log('[selftest] wake done', JSON.stringify(wakeStats));
    return;
  }
  const ctx = new AudioContext({ sampleRate: RATE });
  const src = ctx.createMediaStreamSource(stream);
  const proc = ctx.createScriptProcessor(2048, 1, 1);
  proc.onaudioprocess = (e) => block(new Float32Array(e.inputBuffer.getChannelData(0)));
  src.connect(proc); proc.connect(ctx.destination);
}

// ---------- mic button: record until silence, transcribe (Groq Whisper), send ----------
let rec = null;
async function toggleListen() {
  if (rec) { rec.stop(); return; }
  if (convoCtl?.active()) { convoCtl.end(); return; } // the lit mic: end the voice conversation
  if (S.busy) return;
  if (!S.chatOpen) openChat();
  let stream;
  try { stream = await micStream(); }
  catch { setEmotion('sad', 4); say('I can\'t hear you... the microphone is blocked.'); return; }
  stopSpeech();
  const src = ensureAudio().createMediaStreamSource(stream);
  const micAn = src.context.createAnalyser(); micAn.fftSize = 512; src.connect(micAn);
  const buf = new Uint8Array(512), chunks = [];
  rec = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus' });
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  S.listening = true; micEl.classList.add('rec'); setMode('listen');
  setEmotion('happy', 60);
  showListening(lineIdx % 2 ? 'Aku dengerin. Ngomong aja.' : 'I\'m listening. Go on.');

  const silenceMs = cfg.stt?.silenceMs ?? 1200, maxMs = (cfg.stt?.maxSeconds ?? 20) * 1000;
  const started = performance.now();
  let heard = false, quietSince = performance.now();
  const meter = setInterval(() => {
    micAn.getByteTimeDomainData(buf);
    let sum = 0; for (const v of buf) { const d = (v - 128) / 128; sum += d * d; }
    const level = Math.sqrt(sum / buf.length);
    const t = performance.now();
    if (level > 0.035) { heard = true; quietSince = t; }
    meterBars.forEach((b, i) => { b.style.height = `${4 + Math.min(14, level * 160 * (0.6 + 0.4 * Math.sin(t / 90 + i * 1.3) ** 2))}px`; });
    if ((heard && t - quietSince > silenceMs) || t - started > maxMs || (!heard && t - started > 7000)) rec?.stop();
  }, 60);

  rec.onstop = async () => {
    clearInterval(meter);
    stream.getTracks().forEach((tr) => tr.stop());
    src.disconnect();
    rec = null; S.listening = false; micEl.classList.remove('rec');
    if (!heard) { setEmotion('annoyed', 3); say('Hmph. You didn\'t say anything.'); return; }
    setEmotion('thinking', 30);
    showDots();
    const blob = new Blob(chunks, { type: 'audio/webm' });
    const r = await window.pet.stt(await blob.arrayBuffer(), 'audio/webm');
    if (r.error === 'no-stt-key') {
      setEmotion('annoyed', 5);
      say('I need ears too, baka! Put GROQ_API_KEY in the .env file (free at console.groq.com).'); return;
    }
    if (r.error || !r.text) { setEmotion('sad', 4); say(r.error ? 'I couldn\'t catch that... try again?' : 'Huh? I didn\'t catch that.'); console.error(r.error); return; }
    inputEl.value = r.text;
    send(r.text, r.lang);
  };
  rec.start(250);
}
micEl.addEventListener('click', toggleListen);
window.pet.onVoiceToggle(toggleListen);
