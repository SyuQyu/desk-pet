/**
 * Mouse: the global cursor (from main.js) for look-at and sleep, pixel-exact click-through,
 * and the pointer on her: drag to carry, let go to drop, click to poke, double-click to chat.
 */
import { cfg } from './config.js';
import { now, pick } from './util.js';
import { renderer } from './stage.js';
import { S, setMode, setEmotion, playOnce } from './state.js';
import { say, hideBubble } from './bubble.js';
import { kick, hopInPlace, frameNo } from './loop.js';
import { openChat, overMore, asking, picking } from './chat.js';
import { forgetPerch } from './behavior.js';

/** Where the cursor is (window px), how long the system has been idle (s), when it last moved. */
export const cursor = { x: innerWidth / 2, y: innerHeight / 2, idle: 0 };
/** True while the mouse button is held down on her. */
export let dragging = false;
/** Counts pokes, to take turns between the configured languages. */
export let lineIdx = 0;
let overPet = false, ignoring = true;
const px = new Uint8Array(4);

function alphaAt(x, y) {
  const gl = renderer.getContext();
  const r = renderer.getPixelRatio();
  const gx = Math.floor(x * r), gy = Math.floor((innerHeight - y) * r);
  if (gx < 0 || gy < 0 || gx >= gl.drawingBufferWidth || gy >= gl.drawingBufferHeight) return 0;
  gl.readPixels(gx, gy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return px[3];
}
/** Lets clicks through the window (true) or catches them (false). */
export function setIgnore(v) { if (v !== ignoring) { ignoring = v; window.pet.setIgnoreMouse(v); } }

// Reading a pixel back makes the CPU wait for the GPU, so it is only done when the cursor moved or a new
// frame was drawn since the last read (main.js sends the cursor 20 times a second, moving or not).
let alphaKey = '', alphaHit = false;
window.pet.onCursor((c) => {
  const moved = c.x !== cursor.x || c.y !== cursor.y;
  if (moved) cursor.movedAt = now();
  cursor.x = c.x; cursor.y = c.y; cursor.idle = c.idle;
  if (dragging || S.chatOpen || asking || picking) return;
  const key = `${c.x},${c.y},${frameNo}`;
  if (key !== alphaKey) { alphaKey = key; alphaHit = alphaAt(c.x, c.y) > 10; }
  overPet = alphaHit || overMore(c.x, c.y);
  setIgnore(!overPet);
});

// ---------- drag / poke / double-click to chat ----------
let downAt = null, last = null, lastClick = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!overPet && !S.chatOpen) return;
  if (S.chatOpen && alphaAt(e.clientX, e.clientY) <= 10) return;
  dragging = true; downAt = { x: e.screenX, y: e.screenY }; last = { ...downAt }; kick();
  renderer.domElement.setPointerCapture(e.pointerId);
});
renderer.domElement.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.screenX - last.x, dy = e.screenY - last.y;
  if (dx || dy) window.pet.drag(dx, dy);
  last = { x: e.screenX, y: e.screenY };
  // Picked up: legs dangle, and she's no longer sitting on whatever window she was on.
  if (!S.dragging && Math.hypot(e.screenX - downAt.x, e.screenY - downAt.y) >= 6) {
    S.dragging = true; S.oneShot = null; S.perched = false; forgetPerch();
    if (S.mode === 'sleep') hideBubble();
    if (S.mode !== 'listen') setMode('idle');
    setEmotion('surprised', 30);
  }
});
// Let go: drop to the taskbar, land, and complain about it.
const DROP_LINES = {
  en: ['Hey! Put me down gently next time!', 'Ow... warn me before you drop me!', 'I-I can walk by myself, you know!'],
  id: ['Ih! Turunin pelan-pelan dong!', 'Aduh... bilang dulu kalau mau dilepas!', 'A-aku bisa jalan sendiri tau!'],
};
async function letGo() {
  let fell = false;
  try { fell = await window.pet.fall(); } finally { S.dragging = false; }
  playOnce('land');
  if (!fell) { setEmotion('neutral', 1); return; }
  setEmotion('annoyed', 5);
  if (Math.random() < 0.5) {
    const lines = DROP_LINES[pick(cfg.languages || ['en'])] || DROP_LINES.en;
    say(pick(lines));
  }
}
renderer.domElement.addEventListener('pointerup', (e) => {
  if (!dragging) return;
  dragging = false;
  if (S.dragging) { letGo(); return; }
  if (Math.hypot(e.screenX - downAt.x, e.screenY - downAt.y) >= 4) return;
  const t = now();
  if (t - lastClick < 0.35) openChat(); else poke();
  lastClick = t;
});

function poke() {
  if (S.mode === 'sleep') { setMode('idle'); setEmotion('surprised', 2); say('H-huh?! I wasn\'t sleeping!'); hopInPlace(); return; }
  const langs = cfg.languages || ['en'];
  const lang = langs[lineIdx++ % langs.length];
  const lines = cfg.lines?.[lang] || ['...'];
  setEmotion(pick(['annoyed', 'shy', 'happy']), 4);
  say(pick(lines));
  hopInPlace();
}
