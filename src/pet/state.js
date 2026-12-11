/**
 * The pet's state object `S` (read by the rigs every frame) and the few ways to change her mode,
 * emotion and one-shot clips. Each change wakes the render loop.
 */
import { cfg } from './config.js';
import { now } from './util.js';
import { rig } from './model.js';
import { IDLE_FIDGETS } from './rig-vrm.js';
import { kick } from './loop.js';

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
  blink: 0,
  lookYaw: 0, lookPitch: 0, headYaw: 0, headPitch: 0, headRoll: 0,
  facing: 0,             // -1 left, 1 right, 0 camera
  walkEnabled: cfg.walk !== false,
  chatOpen: false,
  busy: false,
  focus: { phase: 'off' }, // focus mode (Pomodoro) state from main.js, see behavior.js
};

export function setMode(m, secs = 0) {
  if (m !== S.mode) S.modeSince = now();
  if (m !== 'idle' && IDLE_FIDGETS.includes(S.oneShot)) S.oneShot = null; // a fidget never holds up real moves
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
export function setEmotion(e, secs = 6) { S.emotion = e; S.emotionUntil = now() + secs; kick(); }

window.pet.onSetWalk((on) => { S.walkEnabled = on; if (!on && S.mode === 'walk') setMode('idle'); });
