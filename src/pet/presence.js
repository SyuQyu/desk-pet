/**
 * Tells main.js what she's doing (for her Discord status, main/presence.js): checked once a second,
 * sent only when it changed.
 */
import { S } from './state.js';

let was = '';
setInterval(() => {
  const p = {
    mode: S.mode, activity: S.activity, emotion: S.emotion, perched: !!S.perched, hanging: !!S.hanging, carried: !!S.dragging && !S.hanging,
    dance: /^dance/.test(S.oneShot || ''), busy: !!S.busy, talk: !!(S.chatOpen || S.listening),
  };
  const key = JSON.stringify(p);
  if (key !== was) { was = key; window.pet.petState(p); }
}, 1000);
