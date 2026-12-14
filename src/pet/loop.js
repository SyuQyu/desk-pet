/**
 * The frame loop with an adaptive frame rate: per frame it runs the behavior engine, turns, blinks,
 * hops and breathes, drives the mouth from the voice, poses the rig and draws.
 *
 * Full rate (30 fps) only while something visibly moves: walking, talking, a clip or crossfade, a hop, being
 * dragged, a blink, the head turning to the cursor. Standing still she is drawn at 15 fps, asleep at 5
 * (Balanced; see PERF in stage.js). Nothing at all is drawn while the window is hidden, or while a fullscreen
 * app is in front and she's doing nothing. dt is the real time since the last frame, so motion keeps its speed at any rate.
 */
import * as THREE from 'three';
import { cfg } from './config.js';
import { lerp, clamp, now } from './util.js';
import { renderer, scene, camera, root, body, view, perf } from './stage.js';
import { S, rig } from './state.js';
import { voiceActive, voiceAmplitude } from './speech.js';
import { cursor, dragging } from './pointer.js';
import { think, walkStep, walkDir, roamBusy } from './behavior.js';
import { glitching, drawGlitch } from './glitch.js';
import { updateProps, propsMoving } from './props.js';

let baseX = 0; // where she stands in the window (S.rootX, eased); a slide adds to it
let loopTimer = 0, loopRaf = 0, loopStarted = false, nextFrameAt = 0, lastFrameAt = 0;
/** Frames drawn so far (the click-through test re-reads a pixel only after a new frame). */
export let frameNo = 0;
const timer = new THREE.Timer();
let blinkIn = 2 + Math.random() * 3, blinkT = 0;
// Little in-place hop (poke, happy, called): 1 → 0.
let hopT = 0;
export function hopInPlace() { hopT = 1; }

function busyMoving() {
  if (S.mode === 'walk' || S.mode === 'wave' || S.mode === 'listen') return true;
  if (S.speaking || S.talking || S.busy || dragging || S.dragging || S.hanging || roamBusy) return true;
  if (S.oneShot || hopT > 0 || blinkT > 0) return true;
  if (glitching() || propsMoving() || now() < S.actMoving || Math.abs(S.lie - S.lieTo) > 0.01 || Math.abs(S.peekK - S.peekOut) > 0.01 || S.slide !== S.slideTo) return true;
  if (rig?.moving ? rig.moving() : S.emotion !== 'neutral') return true;
  // Still turning: toward where she walks, or her head toward the cursor.
  if (Math.abs(S.facing - (S.mode === 'walk' ? walkDir : 0)) > 0.02) return true;
  return Math.abs(S.lookYaw - (S.lookYawTo ?? S.lookYaw)) > 0.02 || Math.abs(S.lookPitch - (S.lookPitchTo ?? S.lookPitch)) > 0.02;
}
function frameRate() {
  if (!view.visible) return 0;
  const p = perf();
  if (busyMoving() || voiceActive()) return p.move;
  if (view.covered) return 0;
  return S.mode === 'sleep' ? p.sleep : p.idle;
}
// Queue the next frame `ms` from now, aligned to the display's refresh (requestAnimationFrame).
function scheduleFrame(ms) {
  clearTimeout(loopTimer); loopTimer = 0;
  if (loopRaf) return; // one is already waiting for the next refresh
  nextFrameAt = performance.now() + ms;
  const go = () => { loopTimer = 0; loopRaf = requestAnimationFrame(tick); };
  if (ms > 0) loopTimer = setTimeout(go, ms); else go();
}
/** Something started moving: don't sit out a slow frame interval. */
export function kick() {
  if (!loopStarted || !view.visible) return;
  const ms = Math.max(0, 1000 / perf().move - (performance.now() - lastFrameAt) - 4);
  if (!loopRaf && nextFrameAt > performance.now() + ms) scheduleFrame(ms);
}
window.pet.onView((v) => {
  const wasVisible = view.visible;
  Object.assign(view, v);
  const dpr = Math.min(devicePixelRatio, perf().dpr);
  if (dpr !== renderer.getPixelRatio()) { renderer.setPixelRatio(dpr); renderer.setSize(innerWidth, innerHeight); }
  if (view.visible && !wasVisible) timer.update(); // shown again: start from now, not from when she was hidden
  kick();
});

function tick() {
  loopRaf = 0;
  const fps = frameRate();
  // Not drawing: check again now and then (a hidden window gets no animation frames at all; onView wakes it).
  if (!fps) { scheduleFrame(250); return; }
  const start = performance.now();
  lastFrameAt = start;
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.25);
  const t = timer.getElapsed();

  think(now());

  // Facing direction: turn toward walking direction (or what an activity faces), otherwise face the camera.
  const targetFacing = S.mode === 'walk' ? walkDir : S.actFacing ?? 0;
  S.facing = lerp(S.facing, targetFacing, Math.min(1, dt * 6));
  root.rotation.y = S.facing * 1.1 + (S.mode === 'idle' && !S.activity ? Math.sin(t * 0.5) * 0.04 : 0);
  if (S.mode === 'walk') walkStep(dt);
  // Activities: where she stands in the window, her size, lying down, upside down (activities.js).
  baseX = lerp(baseX, S.rootX, Math.min(1, dt * 5));
  S.slide = lerp(S.slide, S.slideTo, Math.min(1, dt * 4));
  if (Math.abs(S.slide - S.slideTo) < 0.004) S.slide = S.slideTo;
  root.position.x = baseX + S.slideX * S.slide;
  root.scale.setScalar(lerp(root.scale.x, S.rootScale, Math.min(1, dt * 5)));
  S.lie = lerp(S.lie, S.lieTo, Math.min(1, dt * 3.2));
  if (Math.abs(S.lie - S.lieTo) < 0.004) S.lie = S.lieTo;
  S.peekK = lerp(S.peekK, S.peekOut, Math.min(1, dt * (S.peekOut ? 4 : 9))); // ducks back fast, leans out slowly
  root.rotation.z = S.flip ? Math.PI : 0;

  // Look at the cursor (not while walking, sleeping or lying down), or at what an activity looks at.
  const looking = S.mode !== 'walk' && S.mode !== 'sleep' && S.lie < 0.3;
  const calm = S.focus.phase === 'focus' ? 0.35 : 1; // focusing: only glances, slowly
  const at = S.lookAt || cursor;
  const yaw = looking ? clamp((at.x - innerWidth / 2) / 600, -0.7, 0.7) * calm : 0;
  const pitch = looking ? clamp((at.y - innerHeight * 0.36) / 600, -0.4, 0.4) * calm : 0;
  S.lookYawTo = yaw; S.lookPitchTo = pitch;
  // Typing (keys keep the system awake while the mouse sits still): she watches the cursor more closely.
  const typing = looking && cursor.idle < 1.5 && now() - (cursor.movedAt || 0) > 2;
  S.lookGain = lerp(S.lookGain, typing ? 1.5 : 1, Math.min(1, dt * 2));
  S.lookYaw = lerp(S.lookYaw, yaw, Math.min(1, dt * 8 * calm));
  S.lookPitch = lerp(S.lookPitch, pitch, Math.min(1, dt * 8 * calm));

  // Blink.
  blinkIn -= dt;
  if (blinkIn <= 0) { blinkT = 0.15; blinkIn = 2 + Math.random() * 4; }
  S.blink = blinkT > 0 ? Math.max(0, Math.sin((1 - (blinkT -= dt) / 0.15) * Math.PI)) : 0;

  // Hop (poke / happy) + breathing.
  if (hopT > 0) hopT = Math.max(0, hopT - dt * 2.5);
  const breathe = S.mode === 'sleep' ? Math.sin(t * 1.2) * 0.012 : Math.sin(t * 2) * 0.008;
  root.position.y = S.rootY + S.slideY * S.slide + breathe * (1 - S.lie) + (hopT > 0 ? Math.sin((1 - hopT) * Math.PI) * 0.12 : 0);
  if (S.mode !== 'walk') { body.rotation.z = lerp(body.rotation.z, S.lean, Math.min(1, dt * 6)); }
  if (S.oneShot && now() > S.oneShotUntil) S.oneShot = null;

  const amp = voiceAmplitude();
  S.mouthOpen = voiceActive() ? lerp(S.mouthOpen, amp, Math.min(1, dt * 18))
    : S.talking ? Math.abs(Math.sin(t * 16)) * 0.7 : lerp(S.mouthOpen, 0, Math.min(1, dt * 12));
  S.speaking = voiceActive() || S.talking;
  rig.pose(S, t, dt);
  updateProps(dt);
  renderer.render(scene, camera);
  drawGlitch();
  frameNo++;
  const next = frameRate();
  scheduleFrame(next ? Math.max(0, 1000 / next - (performance.now() - start) - 4) : 250);
}

/** Starts drawing. PET_PERF_LOG=1 also logs frames drawn per second, every 5 s. */
export function startLoop() {
  loopStarted = true;
  tick();
  if (cfg.perfLog) { let n0 = 0; setInterval(() => { console.log('[perf] fps', ((frameNo - n0) / 5).toFixed(1), S.mode, JSON.stringify(view)); n0 = frameNo; }, 5000); }
}
