/**
 * Mouse: the global cursor (from main.js) for look-at and sleep, pixel-exact click-through,
 * and the pointer on her: drag to carry, let go to drop, click to poke, double-click to chat.
 */
import { cfg } from './config.js';
import { now, pick } from './util.js';
import { renderer, scene, camera } from './stage.js';
import { S, setMode, setEmotion, playOnce } from './state.js';
import { say, hideBubble } from './bubble.js';
import { kick, hopInPlace, frameAt } from './loop.js';
import { openChat, overMore, asking, picking } from './chat.js';
import { forgetPerch, climbOnto } from './behavior.js';
import { activity, endActivity, pokeActivity, hiddenAt } from './activities.js';

/** Where the cursor is (window px), how long the system has been idle (s), when it last moved. */
export const cursor = { x: innerWidth / 2, y: innerHeight / 2, idle: 0 };
/** True while the mouse button is held down on her. */
export let dragging = false;
/** Counts pokes, to take turns between the configured languages. */
export let lineIdx = 0;
let overPet = false, ignoring = true;
const px = new Uint8Array(4);

// Only right after drawing: the picture is gone once the browser has shown it.
function alphaAt(x, y) {
  if (hiddenAt(x, y)) return 0; // clipped away while peeking: clicks there belong to what's underneath
  const gl = renderer.getContext();
  const r = renderer.getPixelRatio();
  const gx = Math.floor(x * r), gy = Math.floor((innerHeight - y) * r);
  if (gx < 0 || gy < 0 || gx >= gl.drawingBufferWidth || gy >= gl.drawingBufferHeight) return 0;
  gl.readPixels(gx, gy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return px[3];
}
/** Lets clicks through the window (true) or catches them (false). */
export function setIgnore(v) { if (v !== ignoring) { ignoring = v; window.pet.setIgnoreMouse(v); } }

// Reading a pixel back makes the CPU wait for the GPU, so it is only done with the cursor over her window, and at
// most 20 times a second: after a frame (she moves under a cursor that stands still), or when none is being drawn.
let alphaAtMs = 0, alphaHit = false, known = false; // known: main.js has said where the cursor is
const inside = () => known && cursor.x >= 0 && cursor.y >= 0 && cursor.x < innerWidth && cursor.y < innerHeight;
const taken = () => dragging || S.chatOpen || asking || picking;
function overHer() { overPet = alphaHit || overMore(cursor.x, cursor.y); setIgnore(!overPet); }
/** Called by the loop right after it drew a frame. */
export function frameDrawn() {
  if (taken() || !inside() || performance.now() - alphaAtMs < 45) return;
  alphaAtMs = performance.now();
  alphaHit = alphaAt(cursor.x, cursor.y) > 10;
  overHer();
}
window.pet.onCursor((c) => {
  const moved = c.x !== cursor.x || c.y !== cursor.y;
  if (moved) cursor.movedAt = now();
  cursor.x = c.x; cursor.y = c.y; cursor.idle = c.idle; known = true;
  if (taken()) return;
  if (!inside()) { alphaHit = false; overHer(); return; }
  if (moved && performance.now() - frameAt() > 150) { renderer.render(scene, camera); frameDrawn(); } // nothing is being drawn now
});

// ---------- drag / poke / double-click to chat ----------
let downAt = null, last = null, lastClick = 0;
renderer.domElement.addEventListener('pointerdown', (e) => {
  if (!overPet && !S.chatOpen) return;
  if (S.chatOpen) { renderer.render(scene, camera); if (alphaAt(e.clientX, e.clientY) <= 10) return; }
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
    if (activity()) endActivity('drag');
    S.dragging = true; S.oneShot = null; S.perched = false; forgetPerch();
    if (S.hanging) { S.hanging = false; clearTimeout(hangTimer); window.pet.hangOff(); }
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
// Let go with her hands at a window's top edge: she grabs it and hangs there (main/roaming.js moves her
// with the window). After a while she pulls herself up onto it, or drops down; picking her up ends it too.
const HANG_LINES = {
  grab: { en: ['W-wait, why am I hanging here?!', 'Hup! Got it. Don\'t you dare shake this window.'],
    id: ['E-eh, kok aku digantung di sini?!', 'Hup! Pegangan dulu. Jangan digoyang-goyang ya!'] },
  tired: { en: ['My arms are tired! I\'m getting down.', 'Okay, that\'s enough hanging around.'],
    id: ['Capek tangannya! Aku turun ya.', 'Udah ah, pegel gelantungan terus.'] },
  lost: { en: ['Hey! Where did it go?!'], id: ['Lho! Jendelanya ke mana?!'] },
};
const line = (k) => { const l = HANG_LINES[k]; return pick(l[pick(cfg.languages || ['en'])] || l.en); };
let hangTimer = null;
async function endHang(how) {
  if (!S.hanging) return;
  clearTimeout(hangTimer);
  const f = await window.pet.hangOff();
  S.hanging = false;
  if (cfg.selftestHang) console.log('[selftest] hang ended', how, JSON.stringify(f));
  if (how === 'tired') {
    if (f && Math.random() < 0.6 && await climbOnto(f)) { if (cfg.selftestHang) console.log('[selftest] climbed up'); return; }
    say(line('tired'));
  } else if (how === 'lost') say(line('lost'));
  S.dragging = true; // keep the hanging pose while she falls
  try { await window.pet.fall(); } finally { S.dragging = false; }
  playOnce('land');
}
window.pet.onHangLost(() => endHang('lost'));
// PET_SELFTEST_HANG="x,y" (DIP): carry her so her hands are at (x, y), let go, and log whether she grabbed on.
if (cfg.selftestHang) setTimeout(async () => {
  const [x, y] = cfg.selftestHang.split(',').map(Number);
  await window.pet.hopTo(x, y - 152 + (window.innerHeight - 50));
  S.dragging = true; await letGo();
  console.log('[selftest] hang', JSON.stringify({ hanging: S.hanging }));
}, 4000);
async function letGo() {
  const hold = await window.pet.hangOn().catch(() => null);
  if (hold) {
    S.dragging = false; S.hanging = true;
    setEmotion('surprised', 3);
    if (Math.random() < 0.7) say(line('grab'));
    hangTimer = setTimeout(() => endHang('tired'), (15 + Math.random() * 20) * 1000);
    return;
  }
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
  if (t - lastClick < 0.35 && !cfg.friend) openChat(); else poke();
  lastClick = t;
});

function poke() {
  window.pet.petState({ poke: true });
  if (activity() && pokeActivity()) return;
  if (S.mode === 'sleep') { setMode('idle'); setEmotion('surprised', 2); say('H-huh?! I wasn\'t sleeping!'); hopInPlace(); return; }
  const langs = cfg.languages || ['en'];
  const lang = langs[lineIdx++ % langs.length];
  const lines = cfg.lines?.[lang] || ['...'];
  setEmotion(pick(['annoyed', 'shy', 'happy']), 4);
  say(pick(lines));
  hopInPlace();
}
