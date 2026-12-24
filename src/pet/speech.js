/**
 * Voice: speaks replies with TTS (fetched from main.js) sentence by sentence while the text still streams in,
 * and measures the voice's level for lip-sync. `utter` is what she is saying right now.
 */
import { clamp } from './util.js';
import { S } from './state.js';
import { sayMore, holdBubble, stopTyping, addDots } from './bubble.js';

let audioCtx, analyser;
const voiceLevel = new Uint8Array(256);
/** The Utterance being spoken, or null. */
export let utter = null;
export function setUtter(u) { utter = u; }
/** performance.now() until which the wake word ignores the mic (her own voice fading out). */
export let mutedUntil = 0;
let resting = false, restTimer = 0;

/** The shared AudioContext (created on first use), with an analyser on the voice output. */
export function ensureAudio() {
  if (!audioCtx) {
    audioCtx = new AudioContext();
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 512;
    analyser.connect(audioCtx.destination);
  }
  clearTimeout(restTimer);
  if (resting) { resting = false; audioCtx.resume(); } // also used to hear when you stop talking
  return audioCtx;
}
// Silent for a while: the sound output is let go, so it doesn't keep running for nothing.
function restSoon() {
  clearTimeout(restTimer);
  restTimer = setTimeout(() => { if (audioCtx.state !== 'running' || voiceActive()) return; if (utter) return restSoon(); resting = true; audioCtx.suspend(); }, 10000);
}
window.pet.onSetSpeak((on) => { S.speak = on; if (!on) utter?.mute(); });
/** True while voice audio is playing. */
export const voiceActive = () => !!utter?.sources.size;

// One thing she says, voiced sentence by sentence. Text can arrive in pieces (feed) while she is
// already talking: each finished sentence gets its TTS fetched right away (one request at a time,
// so the next is ready while the current one plays), decoded, and scheduled on the AudioContext
// clock straight after the previous one: no gaps, no overlaps. The bubble types each sentence at
// the pace of its audio. Without audio (speech off, TTS failed) the text is just typed.
const EMOTION_TAGS = ['happy', 'annoyed', 'shy', 'sad', 'surprised', 'thinking', 'neutral'];
// A sentence ends at ! or ?, or a single full stop (not "..."), followed by a space; or a line break.
const SENTENCE_END = /(?:[!?]+|(?<![.…])\.(?!\.))["')\]”]*\s+|\n+/g;
// A long first sentence may also break at a comma, so the first TTS request is short and quick.
const CLAUSE_END = /[,;:]\s+/g;
export class Utterance {
  constructor({ lang, context = '', ms } = {}) {
    Object.assign(this, { lang, context, ms });
    this.raw = ''; this.rest = ''; this.emotion = null; this.items = []; this.sources = new Set();
    this.done = false; this.cancelled = false; this.silent = !S.speak || S.meeting || S.quiet; // while a meeting is recorded she only writes
    this.fetching = Promise.resolve(); this.nextAt = 0; this.sleepers = new Set(); this.typing = null;
    this.interrupted = new Promise((r) => (this.interrupt = r)); // resolves on cancel or mute
    this.t0 = performance.now();
    this.finished = this.run();
  }
  // Raw reply text as it streams: "[happy] Hi! How are..." → emotion first, then sentences.
  feed(piece) {
    if (this.cancelled || this.done) return;
    this.raw += piece;
    if (this.emotion === null) {
      const r = this.raw.trimStart();
      const m = r.match(/^\[([\w~!. -]{1,20})\]\s*/); // [hmm~] too: a tag of the model's own making is never spoken
      if (m) {
        this.emotion = EMOTION_TAGS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'neutral';
        this.rest = r.slice(m[0].length);
        this.onEmotion?.(this.emotion);
      } else if (r && (r[0] !== '[' || r.length > 22)) { this.emotion = 'neutral'; this.rest = r; }
      else return; // tag not complete yet
    } else this.rest += piece;
    this.cut(false);
  }
  // A short "bentar, aku cek dulu" while the reply is still being worked out: spoken first, and the reply then
  // starts a fresh bubble. Too late once the reply has begun.
  ack(text) {
    if (this.cancelled || this.done || this.raw) return;
    this.push(text);
    this.items.at(-1).ack = true;
    this.fresh = true;
  }
  finish() {
    if (!this.done) {
      if (this.emotion === null) { this.emotion = 'neutral'; this.rest = this.raw.trimStart(); }
      this.done = true;
      this.cut(true);
      this.wake();
    }
    return this.finished;
  }
  // Takes finished sentences off the front of `rest`. The first may be short ("Hmph.") so she starts
  // quickly; later ones are at least ~20 characters, fewer TTS requests and a more natural flow.
  cut(final) {
    for (;;) {
      const min = this.items.length ? 20 : 4;
      let end = -1;
      for (const m of this.rest.matchAll(SENTENCE_END)) {
        if (m.index + m[0].length >= min) { end = m.index + m[0].length; break; }
      }
      if (!this.items.length && (end < 0 || end > 70)) {
        for (const m of this.rest.matchAll(CLAUSE_END)) {
          const e = m.index + m[0].length;
          if (e >= 25 && (end < 0 || e < end)) { end = e; break; }
        }
      }
      if (end < 0) { if (!final || !this.rest.trim()) return; end = this.rest.length; }
      const text = this.rest.slice(0, end).replace(/\[\w+\]/g, '').replace(/\s+/g, ' ').trim();
      this.rest = this.rest.slice(end);
      if (text) this.push(text);
    }
  }
  push(text) {
    const item = { text, first: !this.items.length || !!this.fresh };
    this.fresh = false;
    if (!this.silent) {
      const context = `${this.context} ${this.items.map((i) => i.text).join(' ')}`.slice(-400);
      item.audio = this.fetching
        .then(() => (this.cancelled || this.silent ? null : window.pet.tts(text, this.lang, context)))
        .then((r) => (r && !this.cancelled ? ensureAudio().decodeAudioData(r.audio) : null))
        .catch((err) => { console.error('TTS failed', err); return null; });
      this.fetching = item.audio;
    }
    this.items.push(item);
    this.wake();
  }
  async run() {
    let i = 0;
    while (!this.cancelled) {
      if (i < this.items.length) { const item = this.items[i++]; await this.play(item, item.first); if (item.ack) this.typing.then(() => { if (i === this.items.length && !this.cancelled && !this.done) addDots(); }); continue; }
      if (this.done) break;
      await new Promise((r) => (this.wakeFn = r));
    }
    await this.until(this.nextAt); // last sentence still playing
    await this.typing;
    if (this.cancelled) return;
    if (utter === this) utter = null;
    mutedUntil = performance.now() + 700; // let her own voice fade before listening again
    holdBubble(this.ms ?? 2500);
    console.log('[speech] done', Math.round(performance.now() - this.t0), 'ms,', this.items.length, 'parts');
  }
  async play(item, first) {
    const buf = item.audio ? await Promise.race([item.audio, this.interrupted]) : null;
    if (this.cancelled) return;
    if (!buf || this.silent) {
      await this.until(this.nextAt);
      if (this.cancelled) return;
      await (this.typing = sayMore(item.text, { first }));
      return;
    }
    const ctx = ensureAudio();
    if (ctx.state !== 'running') await ctx.resume();
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(analyser);
    const when = Math.max(ctx.currentTime + 0.02, this.nextAt);
    if (this.nextAt) console.log('[speech] gap', Math.round(Math.max(0, when - this.nextAt) * 1000), 'ms');
    src.start(when);
    this.nextAt = when + buf.duration;
    this.sources.add(src);
    src.onended = () => { this.sources.delete(src); if (!this.sources.size) restSoon(); };
    await this.until(when);
    if (this.cancelled) return;
    if (this.silent) { await (this.typing = sayMore(item.text, { first })); return; } // muted while waiting
    if (first) console.log('[timing] first-audio', Math.round(performance.now() - this.t0));
    this.typing = sayMore(item.text, { first, cps: item.text.length / Math.max(0.3, buf.duration) });
  }
  // Waits until the AudioContext clock reaches t (or she is stopped/muted).
  until(t) {
    const ms = audioCtx && !this.cancelled && !this.silent ? (t - audioCtx.currentTime) * 1000 : 0;
    if (ms <= 0) return Promise.resolve();
    return new Promise((res) => {
      const done = () => { clearTimeout(timer); this.sleepers.delete(done); res(); };
      const timer = setTimeout(done, ms);
      this.sleepers.add(done);
    });
  }
  wake() { const w = this.wakeFn; this.wakeFn = null; w?.(); for (const s of [...this.sleepers]) s(); }
  stopAudio() { for (const s of this.sources) { try { s.stop(); } catch {} } this.sources.clear(); this.nextAt = 0; }
  // Speech turned off: stop the voice now, show the rest as text only.
  mute() { if (this.silent) return; this.silent = true; this.stopAudio(); this.interrupt(); this.wake(); }
  cancel() {
    if (this.cancelled) return;
    this.cancelled = true; this.done = true;
    this.stopAudio(); this.interrupt(); this.wake(); stopTyping();
    if (utter === this) utter = null;
  }
}

/** Says `text` out loud (interrupting whatever she was saying); resolves when she's done. */
export async function speak(text, lang, opts = {}) {
  utter?.cancel();
  const u = utter = new Utterance({ lang, ms: opts.ms });
  u.feed(text);
  await u.finish();
}
/** 0..1 loudness of the voice right now (drives the mouth). */
export function voiceAmplitude() {
  if (!voiceActive()) return 0;
  analyser.getByteTimeDomainData(voiceLevel);
  let sum = 0;
  for (const v of voiceLevel) { const d = (v - 128) / 128; sum += d * d; }
  return clamp(Math.sqrt(sum / voiceLevel.length) * 5, 0, 1);
}
