/**
 * The pet's state object `S` (read by the rigs every frame) and the few ways to change her mode,
 * emotion and one-shot clips. Each change wakes the render loop.
 */
import { cfg } from './config.js';
import { now, pick } from './util.js';
import { rig } from './model.js';
import { isFidget } from './rig-vrm.js';
import { kick } from './loop.js';
import { glitch } from './glitch.js';

export { rig };

export const S = {
  mode: 'idle',          // idle | walk | wave | sleep | listen
  modeSince: 0,
  perched: false,        // sitting on another window's title bar
  hanging: false,        // holding on to another window's top edge
  dragging: false,       // being carried (or falling after being let go)
  oneShot: null, oneShotUntil: 0, // a clip that plays once: hop, land, idle fidgets
  forceClip: null,       // selftest only
  lookGain: 1,           // >1 while the user is typing: she watches the cursor more closely
  modeUntil: 0,
  emotion: 'neutral', emotionUntil: 0,
  talking: false,
  mouthOpen: 0,         // 0..1, from voice audio (or fake flapping while typing)
  speak: cfg.speak !== false,
  listening: false,
  meeting: false,        // a meeting is being recorded (meeting.js)
  quiet: false,          // the user is in a call: she makes no sound and starts nothing lively (behavior.js)
  around: {},            // what the user is doing: { work, music } (main/around.js)
  friend: 0,             // the other character stands on her left (-1) or right (1), 0: isn't here (duo.js)
  duo: false,            // the two of them are talking: she stays put
  groove: 0,             // beats per second she sways to, 0: no music
  blink: 0,
  lookYaw: 0, lookPitch: 0, headYaw: 0, headPitch: 0, headRoll: 0,
  facing: 0,             // -1 left, 1 right, 0 camera
  walkV: 0,              // px/s she is walking right now, + to the right (loop.js)
  headLead: 0,           // radians: her head turns this far ahead of her body
  walkEnabled: cfg.walk !== false,
  chatOpen: false,
  busy: false,
  focus: { phase: 'off' }, // focus mode (Pomodoro) state from main.js, see behavior.js
  // Activities (activities.js) pose her through these; the rig and the render loop read them.
  activity: null,        // 'tv' | 'bed' | 'peek' | null
  pose: null,            // a clip or key pose (poses.js) that wins over everything but being carried: 'sit', 'lie', 'drag'
  seatLift: 0,           // world units: sitting on something this high (the pouf, the bed)
  lean: 0,               // radians, sideways lean of her body (peeking): + leans left
  slide: 0, slideTo: 0, slideX: 0, slideY: 0, // creeping out from behind an edge: offset (world units) at slide 1
  peekDir: 0, peekOut: 0, peekK: 0, // peeking past an edge: where her head goes (-1 left, 1 right), out (1) or ducked (0)
  flip: false, rootY: 0, // upside down, hanging this far up (peeking down from the top edge)
  rootX: 0, rootScale: 1, // where she stands in the window, and how big (the bed needs room)
  actFacing: null,       // which way she faces during an activity (S.facing units), null: as usual
  lookAt: null,          // { x, y } window px she looks at instead of the cursor (the TV, a video window)
  actMoving: 0,          // until this time (s) an activity is moving: full frame rate
};

export function setMode(m, secs = 0) {
  if (m !== S.mode) S.modeSince = now();
  if (m !== 'idle' && isFidget(S.oneShot)) S.oneShot = null; // a fidget never holds up real moves
  S.mode = m; S.modeUntil = secs ? now() + secs : 0;
  kick();
}
/** Plays a one-shot clip (hop, land, stretch...). Returns its length in seconds, 0 if this rig doesn't have it. */
export function playOnce(name) {
  const d = rig?.clipDuration?.(name) || 0;
  if (!d) return 0;
  S.oneShot = name; S.oneShotUntil = now() + d - 0.12;
  kick();
  return d;
}
const lastVersion = {};
/** Dances, greets, bows... (rig-vrm.js): one of the versions she has, not the last one again. Seconds, 0 if she can't now. */
export function gesture(kind) {
  if (S.perched || S.pose || S.dragging || S.hanging || S.activity || S.mode === 'sleep') return 0;
  const all = rig?.clipsOf?.(kind) || [], name = pick(all.length > 1 ? all.filter((n) => n !== lastVersion[kind]) : all);
  if (!name) return 0;
  if (S.mode !== 'idle') setMode('idle');
  const d = playOnce(name);
  if (d) { lastVersion[kind] = name; S.modeSince = now(); if (kind === 'dance' || kind === 'cheer') setEmotion('happy', d); }
  return d;
}
export function setEmotion(e, secs = 6) {
  // Flustered or cross, she sometimes flickers: she's a digital being after all.
  if (e !== S.emotion && (e === 'surprised' || e === 'annoyed') && Math.random() < 0.22) glitch(260 + Math.random() * 200, 0.7);
  S.emotion = e; S.emotionUntil = now() + secs; kick();
}

window.pet.onSetWalk((on) => { S.walkEnabled = on; if (!on && S.mode === 'walk') setMode('idle'); });
