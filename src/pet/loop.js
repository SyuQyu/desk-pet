/**
 * The frame loop with an adaptive frame rate: per frame it runs the behavior engine, turns, blinks,
 * hops and breathes, drives the mouth from the voice, poses the rig and draws.
 *
 * Full rate (60 fps) only while something visibly moves: walking, talking, a clip or crossfade, a hop, being
 * dragged, a blink, the head turning to the cursor. Standing still she is drawn at 30 fps, asleep at 20
 * (Balanced; see PERF in stage.js). Nothing at all is drawn while the window is hidden, or while a fullscreen
 * app is in front and she's doing nothing. dt is the real time since the last frame, so motion keeps its speed at any rate.
 */
import * as THREE from 'three';
import { cfg } from './config.js';
import { lerp, clamp, now } from './util.js';
import { renderer, scene, camera, root, body, view, perf } from './stage.js';
import { S, rig } from './state.js';
import { voiceActive, voiceAmplitude } from './speech.js';
import { cursor, dragging, frameDrawn } from './pointer.js';
import { think, walkStep, walkDir, roamBusy } from './behavior.js';
import { WALK_FACING, WALK_SPEED } from './rig-vrm.js';
import { Spring } from './motion.js';
import { glitching, drawGlitch } from './glitch.js';
import { updateProps, propsMoving } from './props.js';
import { placeBubble } from './bubble.js';

// Everything that moves her as a whole goes through a spring: no abrupt starts, stops or turns.
const sp = { facing: new Spring(), walk: new Spring(), baseX: new Spring(), slide: new Spring(), scale: new Spring(1), peek: new Spring(), yaw: new Spring(), pitch: new Spring(), lean: new Spring(), sway: new Spring() };
let loopTimer = 0, loopRaf = 0, loopStarted = false, nextFrameAt = 0, lastFrameAt = 0;
/** Frames drawn so far, and when the last one was (performance.now). */
export let frameNo = 0;
export const frameAt = () => lastFrameAt;
const timer = new THREE.Timer();
let blinkIn = 2 + Math.random() * 3, blinkT = 0;
// Little in-place hop (poke, happy, called): 1 → 0.
let hopT = 0;
const crown = new THREE.Vector3();
// The mouse resting somewhere: she doesn't stare at it, but looks about a little, and back.
const glance = { yaw: 0, pitch: 0, next: 0 };
function lookAbout(t) {
  if (t < glance.next) return;
  const away = Math.random() < 0.55;
  glance.yaw = away ? (Math.random() - 0.5) * 0.8 : 0; glance.pitch = away ? (Math.random() - 0.6) * 0.3 : 0;
  glance.next = t + (away ? 1.2 + Math.random() * 2.2 : 2.5 + Math.random() * 4);
}
export function hopInPlace() { hopT = 1; }

function busyMoving() {
  if (S.mode === 'walk' || S.mode === 'wave' || S.mode === 'listen') return true;
  if (S.speaking || S.talking || S.busy || dragging || S.dragging || S.hanging || roamBusy) return true;
  if (S.oneShot || hopT > 0 || blinkT > 0) return true;
  if (glitching() || propsMoving() || now() < S.actMoving || sp.peek.busy(S.peekOut) || sp.slide.busy(S.slideTo) || sp.scale.busy(S.rootScale) || S.walkV) return true;
  if (rig?.moving ? rig.moving() : S.emotion !== 'neutral') return true;
  // Still turning: toward where she walks, or her head toward the cursor.
  if (sp.facing.busy(facingTo(), 0.02)) return true;
  return Math.abs(S.lookYaw - (S.lookYawTo ?? S.lookYaw)) > 0.02 || Math.abs(S.lookPitch - (S.lookPitchTo ?? S.lookPitch)) > 0.02;
}
// Which way she should be facing now. A walk that is ending is finished facing the way she goes.
function facingTo() {
  if (S.mode === 'walk') return walkDir * WALK_FACING;
  if (Math.abs(S.walkV) > WALK_SPEED * 0.35) return Math.sign(S.walkV) * WALK_FACING;
  return S.actFacing ?? 0;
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
  // At full rate the display's own refresh is the clock: a timer in between would miss one now and then.
  if (ms > 13) loopTimer = setTimeout(go, ms); else go();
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
  if (start - lastFrameAt < 1000 / fps - 5) { loopRaf = requestAnimationFrame(tick); return; } // a 144 Hz display
  lastFrameAt = start;
  timer.update();
  const dt = Math.min(timer.getDelta(), 0.25);
  const t = timer.getElapsed();

  think(now());

  // Facing direction: toward where she walks (or what an activity faces), otherwise the camera.
  const face = facingTo();
  if (S.facing !== sp.facing.x) sp.facing.x = S.facing; // set by hand somewhere
  S.facing = sp.facing.to(face, 0.11, dt);
  S.headLead = clamp((face - S.facing) * 0.5, -0.5, 0.5);
  // Walking: she turns first and sets off as she comes round, and slows down before she stops.
  if (S.dragging || S.hanging || roamBusy) sp.walk.set(0);
  const going = S.mode === 'walk' ? walkDir * WALK_SPEED * clamp((S.facing * walkDir / WALK_FACING - 0.45) / 0.45, 0, 1) : 0;
  S.walkV = sp.walk.to(going, 0.11, dt);
  if (!going && Math.abs(S.walkV) < 4) S.walkV = sp.walk.set(0);
  walkStep(S.walkV * dt);
  root.rotation.y = S.facing * 1.1 + Math.sin(t * 0.5) * 0.04 * sp.sway.to(S.mode === 'idle' && !S.activity ? 1 : 0, 0.3, dt);
  // Activities: where she stands in the window, her size, upside down (activities.js).
  S.slide = sp.slide.x === S.slide ? sp.slide.to(S.slideTo, 0.14, dt) : sp.slide.set(S.slide);
  root.position.x = sp.baseX.to(S.rootX, 0.14, dt) + S.slideX * S.slide;
  root.scale.setScalar(sp.scale.to(S.rootScale, 0.16, dt));
  S.peekK = sp.peek.to(S.peekOut, S.peekOut ? 0.15 : 0.06, dt); // ducks back fast, leans out slowly
  root.rotation.z = S.flip ? Math.PI : 0;

  // Look at the cursor (not while walking, sleeping or lying down), or at what an activity looks at.
  const looking = S.mode !== 'walk' && S.mode !== 'sleep' && S.pose !== 'lie';
  const calm = S.focus.phase === 'focus' ? 0.35 : 1; // focusing: only glances, slowly
  const at = S.lookAt || cursor;
  const resting = looking && !S.lookAt && S.mode === 'idle' && !S.activity && !S.chatOpen && !S.busy && calm === 1 && now() - (cursor.movedAt || 0) > 5;
  if (resting) lookAbout(now()); else glance.yaw = glance.pitch = 0;
  const yaw = looking ? clamp((at.x - innerWidth / 2) / 600 + glance.yaw, -0.7, 0.7) * calm : 0;
  const pitch = looking ? clamp((at.y - innerHeight * 0.36) / 600 + glance.pitch, -0.4, 0.4) * calm : 0;
  S.lookYawTo = yaw; S.lookPitchTo = pitch;
  // Typing (keys keep the system awake while the mouse sits still): she watches the cursor more closely.
  const typing = looking && cursor.idle < 1.5 && now() - (cursor.movedAt || 0) > 2;
  S.lookGain = lerp(S.lookGain, typing ? 1.5 : 1, Math.min(1, dt * 2));
  S.lookYaw = sp.yaw.to(yaw, 0.1 / calm, dt);
  S.lookPitch = sp.pitch.to(pitch, 0.1 / calm, dt);

  // Blink.
  blinkIn -= dt;
  if (blinkIn <= 0) { blinkT = 0.15; blinkIn = 2 + Math.random() * 4; }
  S.blink = blinkT > 0 ? Math.max(0, Math.sin((1 - (blinkT -= dt) / 0.15) * Math.PI)) : 0;

  // Hop (poke / happy).
  if (hopT > 0) hopT = Math.max(0, hopT - dt * 2.5);
  root.position.y = S.rootY + S.slideY * S.slide + (hopT > 0 ? Math.sin((1 - hopT) * Math.PI) * 0.12 : 0);
  if (S.mode !== 'walk') body.rotation.z = sp.lean.to(S.lean, 0.12, dt);
  if (S.oneShot && now() > S.oneShotUntil) S.oneShot = null;

  const amp = voiceAmplitude();
  S.mouthOpen = voiceActive() ? lerp(S.mouthOpen, amp, Math.min(1, dt * 18))
    : S.talking ? Math.abs(Math.sin(t * 16)) * 0.7 : lerp(S.mouthOpen, 0, Math.min(1, dt * 12));
  S.speaking = voiceActive() || S.talking;
  rig.pose(S, t, dt);
  updateProps(dt, rig, root, S);
  if (rig.headTop?.(crown)) { crown.project(camera); placeBubble(((crown.x + 1) / 2) * innerWidth, ((crown.y + 1) / 2) * innerHeight, dt); }
  renderer.render(scene, camera);
  drawGlitch();
  frameDrawn();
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
