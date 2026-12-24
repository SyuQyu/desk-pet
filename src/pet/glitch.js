/**
 * A digital glitch on her: colour-split ghosts (blossom and teal, not raw red/blue), rows torn sideways,
 * scanlines, a jolt, and now and then a dropped frame. For the length of a glitch the WebGL canvas is hidden
 * and a 2D overlay draws those copies of it; between glitches nothing extra runs at all. A burst is a few
 * drawImage calls per frame for well under a second, so it costs next to nothing on a weak PC.
 */
import { renderer } from './stage.js';
import { kick } from './loop.js';

const src = renderer.domElement;
/** The 2D overlay; it gets the same clip as the WebGL canvas (see setClip). */
export const overlay = document.createElement('canvas');
overlay.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;display:none';
src.after(overlay);
const g = overlay.getContext('2d');
const tint = document.createElement('canvas'), tg = tint.getContext('2d');
const GHOSTS = ['rgb(232, 160, 184)', 'rgb(95, 143, 168)'];

let until = 0, power = 1, shown = false, frame = 0;
let away = false, morph = null; // away: nothing of her is drawn; morph: she is appearing (dir 1) or going (-1)
/** True while a glitch is playing. */
export const glitching = () => performance.now() < until || !!morph;
/** Not to be seen at all, until show() or glitchIn(). */
export function hide() { away = true; src.style.opacity = '0'; }
export function show() { away = false; morph = null; src.style.opacity = shown ? '0' : ''; kick(); }
/** She appears out of nothing: torn rows first, more and more of them, then all of her. */
export function glitchIn(ms = 950) { away = false; morph = { dir: 1, ms, t: 0, last: 0 }; kick(); }
/** The other way round: she breaks up and is gone. */
export function glitchOut(ms = 850) { morph = { dir: -1, ms, t: 0, last: 0 }; kick(); }
// How much of her is there now, 0 to 1. Counted in drawn frames: a slow first frame doesn't skip the beginning.
function presence() {
  const n = performance.now();
  morph.t += Math.min(40, morph.last ? n - morph.last : 0); morph.last = n;
  const k = Math.min(1, morph.t / morph.ms);
  return morph.dir > 0 ? k : 1 - k;
}
// The same row is on or off for a few frames, so she comes in pieces and not as noise.
const rowOn = (row, beat, k) => { const x = Math.sin(row * 127.1 + beat * 311.7) * 43758.5453; return x - Math.floor(x) < k; };
/** Glitches for `ms` milliseconds; `strength` ~0.5 (a flicker) to 1.5 (a big one). */
export function glitch(ms = 650, strength = 1) {
  power = Math.max(glitching() ? power : 0, strength);
  until = Math.max(until, performance.now() + ms);
  kick();
}
/** Cuts both canvases to the same shape (CSS clip-path value, '' for none). */
export function setClip(path) { src.style.clipPath = path; overlay.style.clipPath = path; }

function ghost(color) {
  tg.globalCompositeOperation = 'copy';
  tg.drawImage(src, 0, 0);
  tg.globalCompositeOperation = 'source-in';
  tg.fillStyle = color;
  tg.fillRect(0, 0, tint.width, tint.height);
  return tint;
}

/** Called right after each frame is drawn. */
export function drawGlitch() {
  if (!glitching()) {
    if (shown) { shown = false; overlay.style.display = 'none'; src.style.opacity = away ? '0' : ''; }
    return;
  }
  const w = src.width, h = src.height, r = renderer.getPixelRatio();
  if (overlay.width !== w || overlay.height !== h) { overlay.width = w; overlay.height = h; }
  if (tint.width !== w || tint.height !== h) { tint.width = w; tint.height = h; }
  if (!shown) { shown = true; overlay.style.display = 'block'; src.style.opacity = '0'; }
  frame++;
  const there = morph ? presence() : 1, force = morph ? 0.5 + 1.5 * (1 - there) : power;
  g.clearRect(0, 0, w, h);
  if (morph && morph.t >= morph.ms) { away = morph.dir < 0; morph = null; if (away) return; }
  if (Math.random() < 0.1 * force) return; // dropped frame: she blinks out
  const k = force * (0.5 + Math.random());
  const jolt = Math.random() < 0.3 ? Math.round((Math.random() - 0.5) * 12 * k * r) : 0;
  const split = Math.round((2 + Math.random() * 6) * k * r);
  g.globalAlpha = 0.8;
  g.drawImage(ghost(GHOSTS[0]), jolt - split, 0);
  g.drawImage(ghost(GHOSTS[1]), jolt + split, Math.round((Math.random() - 0.5) * 3 * r));
  g.globalAlpha = 1;
  // Her, row band by row band; some bands torn sideways.
  for (let y = 0; y < h;) {
    const bh = Math.min(h - y, Math.round((5 + Math.random() * 38) * r));
    const tear = Math.random() < 0.22 * force ? Math.round((Math.random() - 0.5) * 34 * k * r) : 0;
    g.drawImage(src, 0, y, w, bh, jolt + tear, y, w, bh);
    y += bh;
  }
  // Scanlines: thin rows taken out of what was drawn (only alpha matters here).
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = 'rgba(59, 42, 70, 0.3)';
  const step = Math.max(2, Math.round(3 * r));
  for (let y = frame % 2; y < h; y += step) g.fillRect(0, y, w, Math.max(1, Math.round(r)));
  g.globalCompositeOperation = 'source-over';
  if (there < 1) { // the rows that aren't there yet
    const row = Math.round(9 * r), beat = Math.floor(performance.now() / 70), part = 0.06 + 0.94 * there * there * (3 - 2 * there);
    for (let y = 0, i = 0; y < h; y += row, i++) if (!rowOn(i, beat, part)) g.clearRect(0, y, w, row);
  }
}
