/**
 * Speech bubble: typewriter text paced to the voice, auto-hide timing, and the thinking-dots and
 * listening-meter states. `say(text)` is also exposed as window.petSay for debugging.
 */
import { $ } from './config.js';
import { S } from './state.js';
import { clamp } from './util.js';
import { Spring } from './motion.js';

export const bubbleEl = $('bubble'), textEl = $('text');
let bubbleTimer, typeTimer, typeDone = null, typeTarget = '', sayHook = null;
/** Runs `fn` whenever she is about to say something (activities.js: a peek ends so the bubble can be read). */
export function onSay(fn) { sayHook = fn; }

// ---------- where it is: just above her head, wherever that is (standing, sitting, lying in bed, on a window) ----------
const at = { x: new Spring(innerWidth / 2), y: new Spring(386) }, aim = { x: innerWidth / 2, y: 386 };
let placed = '';
/** Called every frame with the top of her head, in px from the left and the bottom of the window. */
export function placeBubble(x, y, dt) {
  // Small sways don't move it: it would be hard to read.
  if (Math.abs(x - aim.x) > 9) aim.x = x;
  if (Math.abs(y - 4 - aim.y) > 7) aim.y = y - 4;
  const shown = bubbleEl.classList.contains('show'), half = bubbleEl.offsetWidth / 2;
  const cx = clamp(aim.x, Math.min(half + 8, innerWidth / 2), Math.max(innerWidth - half - 8, innerWidth / 2));
  const by = Math.max(60, Math.min(aim.y, innerHeight - bubbleEl.offsetHeight - 14)); // all of it in the window, clear of the chat box
  if (shown) { at.x.to(cx, 0.09, dt); at.y.to(by, by > at.y.x ? 0.04 : 0.09, dt); } else { at.x.set(cx); at.y.set(by); }
  const tail = clamp(aim.x - at.x.x, -Math.max(0, half - 24), Math.max(0, half - 24));
  const css = `${at.x.x.toFixed(1)}px ${at.y.x.toFixed(1)}px ${tail.toFixed(1)}px`;
  if (css === placed) return;
  placed = css;
  const [l, b, t] = css.split(' ');
  bubbleEl.style.left = l; bubbleEl.style.bottom = b; bubbleEl.style.setProperty('--tail', t);
}

/** Cancels the pending auto-hide. */
export function clearBubbleTimer() { clearTimeout(bubbleTimer); }
/** Runs `fn` after `ms` as the bubble's pending timer (does not cancel an earlier one). */
export function setBubbleTimer(fn, ms) { bubbleTimer = setTimeout(fn, ms); }

/** Finishes the typewriter at once (full text shown) and resolves whoever waits on it. */
export function stopTyping() {
  clearInterval(typeTimer); typeTimer = null; S.talking = false;
  if (typeTarget) { textEl.textContent = typeTarget; scrollBubble(); }
  const done = typeDone; typeDone = null; done?.();
}
// Types `text` after `base` (already in the bubble) at `cps` characters a second, by the clock so it
// keeps pace with the voice. Resolves when it's all there or when something else takes the bubble.
function typeInto(base, text, cps = 57) {
  stopTyping();
  typeTarget = base + text;
  textEl.textContent = base; S.talking = true;
  const start = performance.now();
  return new Promise((res) => {
    typeDone = res;
    typeTimer = setInterval(() => {
      const i = Math.ceil(((performance.now() - start) / 1000) * cps);
      textEl.textContent = base + text.slice(0, i);
      scrollBubble();
      if (i >= text.length) stopTyping();
    }, 30);
  });
}
// Long text: keep the newest line in view, with a soft fade over the older ones scrolled away.
function scrollBubble() { textEl.scrollTop = textEl.scrollHeight; textEl.classList.toggle('more', textEl.scrollTop > 0); }
function showBubble(thinking = false) {
  clearTimeout(bubbleTimer);
  bubbleEl.classList.toggle('thinking', thinking);
  bubbleEl.classList.remove('dots', 'listening', 'has-more', 'long');
  bubbleEl.classList.add('show');
}
/** Hides the bubble after `ms` (0: keep it up). */
export function holdBubble(ms) {
  clearTimeout(bubbleTimer);
  if (ms > 0) bubbleTimer = setTimeout(() => bubbleEl.classList.remove('show'), ms);
}
export function say(text, { ms, typewriter = true, thinking = false, cps } = {}) {
  sayHook?.();
  showBubble(thinking);
  stopTyping();
  textEl.classList.remove('more');
  if (!typewriter) { typeTarget = text; textEl.textContent = text; requestAnimationFrame(scrollBubble); }
  else typeInto('', text, cps ?? 57);
  holdBubble(ms ?? 2500 + text.length * (cps ? 1000 / cps : 55));
}
/** Adds one more sentence of a reply that is still being spoken. */
export function sayMore(text, { cps, first } = {}) {
  sayHook?.();
  showBubble();
  return typeInto(first ? '' : `${typeTarget} `, text, cps);
}
// Bubble states: animated dots while thinking, a live level meter while listening.
export function showDots(text = '') { say(text, { ms: 0, typewriter: false, thinking: true }); bubbleEl.classList.add('dots'); }
/** The dots under a line she has just said ("bentar ya"): the rest is still coming. */
export function addDots() { bubbleEl.classList.add('dots'); }
export function showListening(text) { say(text, { ms: 0, typewriter: false, thinking: true }); bubbleEl.classList.add('listening'); }
export function hideBubble() { clearTimeout(bubbleTimer); stopTyping(); bubbleEl.classList.remove('show'); }
window.petSay = say;
