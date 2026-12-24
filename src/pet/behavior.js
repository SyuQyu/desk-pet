/**
 * Behavior engine: what she does on her own each frame (think), walking along the taskbar,
 * roaming onto the window you use, small pranks (mischief), and staying calm in focus mode.
 */
import { cfg, $ } from './config.js';
import { now, pick, wait } from './util.js';
import { view, LEDGE_PX } from './stage.js';
import { S, rig, setMode, setEmotion, playOnce, gesture } from './state.js';
import { IDLE_FIDGETS, WALK_SPEED, isFidget } from './rig-vrm.js';
import { say, hideBubble } from './bubble.js';
import { speak } from './speech.js';
import { hopInPlace } from './loop.js';
import { cursor, dragging } from './pointer.js';
import { QUIET } from './listen.js';
import { fits } from './fits.js';
import { tickActivity, autoActivity, sleepInBed, nightClothes, endActivity } from './activities.js';
import { tickDuo, friendHere } from './duo.js';

let nextDecision = now() + 3, walkPending = false;
/** -1 walking left, 1 walking right. */
export let walkDir = 1;
const SLEEP_AFTER = cfg.sleepAfterSec ?? 120;

// ---------- focus mode (Pomodoro): calm while focusing, a small ring shows time left ----------
const focusEl = $('focus'), focusBar = focusEl.querySelector('.bar'), focusMin = $('focus-min');
function drawFocus() {
  const f = S.focus, on = f.phase !== 'off';
  focusEl.classList.toggle('on', on);
  focusEl.classList.toggle('break', f.phase === 'break');
  if (!on) return;
  const left = Math.max(0, f.endsAt - Date.now()), total = Math.max(1, f.endsAt - f.startedAt);
  focusBar.style.strokeDashoffset = String(100 - (100 * (total - left)) / total); // fills up as time passes
  focusMin.textContent = String(Math.ceil(left / (f.minMs || 60000)));
}
function setFocus(st) {
  const was = S.focus.phase;
  S.focus = st || { phase: 'off' };
  // After focusing, let her settle before any prank or climb.
  if (was === 'focus' && S.focus.phase !== 'focus') { nextMischief = Math.max(nextMischief, now() + mischiefGap()); nextDecision = now() + 20; }
  drawFocus();
}
window.pet.onFocusState(setFocus);
window.pet.focusState().then(setFocus);
setInterval(drawFocus, 1000);

// ---------- think: one decision step, called every frame ----------
export function think(t) {
  // PET_SELFTEST_MODE=walk | wave | sleep | emotion:annoyed — pin a state for snapshots.
  if (cfg.selftestMode) {
    const [k, v] = cfg.selftestMode.split(':');
    if (k === 'fg') { if (!S.fgLogged) { S.fgLogged = true; window.pet.foreground().then((f) => console.log('[selftest] fg', JSON.stringify(f))); } return; }
    if (k === 'emotion') setEmotion(v, 99);
    else if (k === 'clip') { const [c, at] = v.split('@'); S.forceClip = c; S.forceTime = at ? Number(at) : null; } // clip:yawn@1.5
    else if (k === 'perch') S.perched = true;          // sitting on a title bar
    else if (k === 'drag') S.dragging = true;          // being carried
    else if (k === 'busy') { S.busy = true; setEmotion('thinking', 99); } // waiting for the AI
    else if (k === 'talk') S.talking = true;           // mouth moving, talk clip
    else if (S.mode !== k) setMode(k);
    return;
  }
  // Focus mode: stay put and quiet. Reading counts as working, so no dozing off either.
  if (cfg.friend) { friendThink(t); return; }
  tickDuo(t);
  if (songAt) joinSong(t);
  if (S.hanging) return; // holding on to a window's edge (pointer.js decides when she lets go)
  // Watching TV, on the bed, peeking (activities.js): that runs things until it ends.
  if (tickActivity(t)) {
    if (t > aroundAt) checkAround(t);
    if (S.emotion !== 'neutral' && t > S.emotionUntil && !S.busy) S.emotion = 'neutral';
    if (S.modeUntil && t > S.modeUntil) setMode('idle');
    return;
  }
  if (S.focus.phase === 'focus') {
    if (S.mode === 'sleep') { setMode('idle'); hideBubble(); }
    if (S.mode === 'walk' || S.mode === 'wave') setMode('idle');
    if (perch && !roamBusy) roamDown();
    if (S.emotion !== 'neutral' && t > S.emotionUntil && !S.busy) S.emotion = 'neutral';
    return;
  }
  // Sleep when the user has been away; wake when they come back.
  // A video playing means you're watching, not away: she stays up (unless you've been gone 20 minutes).
  if (!S.chatOpen && cursor.idle >= SLEEP_AFTER && S.mode !== 'sleep' && !((video || S.around.music) && cursor.idle < VIDEO_AWAKE)) {
    if (perch) { if (!roamBusy) roamDown(); return; } // doze on the taskbar, not on a window's edge
    if (roamBusy || sleepInBed()) return; // always in her bed; the clip below lies flat on the floor, for models without poses
    setMode('sleep'); if (!QUIET) say('Zzz...', { ms: 0, typewriter: false });
  }
  if (S.mode === 'sleep') {
    if (cursor.idle < 2) {
      setMode('wave', 2); setEmotion('shy', 4); hideBubble();
      const id = (cfg.languages || [])[1] === 'id' && Math.random() < 0.5;
      const near = (S.around.bond || 0) >= 2;
      if (!QUIET) say(id ? (near ? 'Kamu balik! Aku nungguin dari tadi. ...Eh, lupain.' : 'Oh, kamu balik! B-bukan berarti aku kangen ya.') : near ? 'You\'re back! I was waiting. ...F-forget I said that.' : 'Oh, you\'re back! N-not that I missed you.');
    }
    return;
  }
  if (S.emotion !== 'neutral' && t > S.emotionUntil && !S.busy) S.emotion = 'neutral';
  if (S.modeUntil && t > S.modeUntil) setMode('idle');
  if (S.chatOpen || dragging || S.dragging || S.busy) return;
  if (view.covered) return; // a game or video is fullscreen: stand still, don't wander over it

  if (t > videoCheckAt) checkVideo(t);
  if (t > aroundAt) checkAround(t);
  if (S.duo) return; // the two of them are talking
  if (S.mode === 'idle' && t > nextDecision && !roamBusy && !isFidget(S.oneShot)) {
    if (cfg.selftestAct) { nextDecision = t + 999; return; } // PET_SELFTEST_ACT: only what the test asks for
    if (t > nextMischief && cursor.idle < 90 && !S.quiet) { mischief(t); nextDecision = t + 6; return; }
    if (perch) {
      if (t > perch.until) roamDown(); else checkPerch();
      nextDecision = t + 5 + Math.random() * 8;
      return; // sitting on a window: no walking or waving off the edge
    }
    decide(t);
  }
}

// ---------- what she does next, on her own ----------
// A weighted pick each time she's free, so walking is one thing among many: standing about, a fidget, a wave,
// climbing onto a window, watching TV, a rest on her bed, peeking, a glitch. Each has a cooldown so nothing
// repeats too soon. The bigger ones only start while you're around (they're for you to see).
const CHOICES = [
  // name, weight, cooldown (s), allowed now?
  ['stand', 16, 0],
  ['walk', 20, 0, () => S.walkEnabled],
  ['fidget', 12, 15, (t) => !S.oneShot && t - S.modeSince > 8],
  ['wave', 5, 40],
  ['dance', 6, 150, () => cursor.idle < 90],
  ['gesture', 10, 35, () => cursor.idle < 90],
  ['climb', 12, 60, () => cfg.roam !== false],
  ['tv', 9, 200, () => cursor.idle < 90], // a video playing changes this one (see decide)
  ['bed', 7, 260, () => cursor.idle < 90],
  ['laptop', 6, 300, () => cursor.idle < 90],
  ['phone', 7, 260, () => cursor.idle < 90],
  ['pc', 6, 320, () => cursor.idle < 90],
  ['read', 6, 320, () => cursor.idle < 90],
  ['coffee', 6, 300, () => cursor.idle < 90],
  ['snack', 5, 340, () => cursor.idle < 90],
  ['guitar', 4, 420, () => cursor.idle < 90],
  ['music', 0, 120, () => cursor.idle < VIDEO_AWAKE], // only while a song is on (fits)
  ['peek', 7, 100, () => cfg.roam !== false && cursor.idle < 90],
  ['glitch', 4, 70],
];
const lastDone = { read: now() - 230, coffee: now() - 200, snack: now() - 250, guitar: now() - 300, laptop: now() - 240, phone: now() - 180, pc: now() - 200, tv: now() - 140, bed: now() - 200, peek: now() - 60, climb: now() - 30 }; // not all in the first minute
// Is a video open? Checked every 15 s while she's free (one call to the window helper that's already running).
// While one is, watching it is by far the likeliest pick, and she rejoins soon after a break.
let video = null, videoCheckAt = 0;
const VIDEO_AWAKE = 20 * 60;
async function checkVideo(t) {
  videoCheckAt = t + 15;
  const v = await window.pet.videoWindow().catch(() => null);
  const isNew = v && (!video || video.title !== v.title);
  video = v;
  if (isNew && !S.activity) nextDecision = Math.min(nextDecision, now() + 3 + Math.random() * 12); // she notices it
}
// What the user is up to (main/around.js), every 15 s: she joins in, or keeps quiet while they're in a call.
let aroundAt = now() + 8;
// A song has just been put on: she drops what she picked herself (not what you asked for, not her sleep) and dances along.
let songAt = 0;
function joinSong(t) {
  if (!S.around.music || S.activity === 'music' || t > songAt + 90) { songAt = 0; return; }
  if (t < songAt || S.dragging || S.hanging || roamBusy || S.duo || S.mode === 'sleep' || S.quiet) return;
  if (S.activity && (S.asked || S.activity === 'bed' || S.activity === 'peek')) return;
  if (autoActivity('music')) { lastDone.music = t; songAt = 0; }
}
async function checkAround(t) {
  aroundAt = t + 15;
  if (cfg.followUser === false) return;
  const was = S.around, a = await window.pet.around().catch(() => ({})) || {};
  S.around = a; S.quiet = a.work === 'meet';
  if (a.music && !was.music) songAt = now() + 1 + Math.random() * 3;
  if (S.quiet && ['music', 'guitar', 'pc'].includes(S.activity)) endActivity('stop');
  if (S.activity === 'music' && !S.asked && !a.music) endActivity('done'); // the song stopped
  if (!S.activity && ((a.music && !was.music) || (a.work && a.work !== was.work))) nextDecision = Math.min(nextDecision, now() + 4 + Math.random() * 14); // noticed
  nightClothes();
}
const VIDEO_TV = ['tv', 80, 40];
function decide(t) {
  const table = CHOICES.map((c) => (video && !S.quiet && c[0] === 'tv' ? VIDEO_TV : c)).flatMap(([n, wt, cd, can]) => { const f = fits(n, wt, cd, S.around, undefined, friendHere()); return f ? [[n, ...f, can]] : []; });
  const ok = table.filter(([n, , cd, can]) => t - (lastDone[n] ?? -1e9) >= cd && (!can || can(t)));
  let r = Math.random() * ok.reduce((a, c) => a + c[1], 0), pickd = 'stand';
  for (const [n, wt] of ok) { if ((r -= wt) < 0) { pickd = n; break; } }
  lastDone[pickd] = t;
  if (cfg.perfLog) console.log('[decide]', pickd);
  nextDecision = t + 6 + Math.random() * 8;
  if (pickd === 'walk') { walkDir = Math.random() < 0.5 ? -1 : 1; setMode('walk', 2.5 + Math.random() * 4); return; }
  if (pickd === 'wave' || pickd === 'dance' || pickd === 'gesture') {
    const d = gesture(pickd === 'wave' ? 'greet' : pickd === 'dance' ? 'dance' : pick(['cheer', 'beckon', 'callout', 'invite', 'bow', 'beckon', 'callout']));
    if (d) nextDecision = t + d + 3 + Math.random() * 6; else if (pickd === 'wave') setMode('wave', 2);
    return;
  }
  if (pickd === 'fidget') {
    const fidget = cursor.idle > 40 && Math.random() < 0.6 ? 'yawn' : pick(IDLE_FIDGETS);
    if (playOnce(fidget)) { S.modeSince = t; nextDecision = t + rig.clipDuration(fidget) + 3 + Math.random() * 5; }
    return;
  }
  if (pickd === 'climb') { climbSomewhere(t); nextDecision = t + 8; return; }
  if (pickd !== 'stand' && autoActivity(pickd)) nextDecision = t + 12;
}
// Onto the window you're in, or else the top-most one with room above it.
async function climbSomewhere(t) {
  const f = await window.pet.targetWindow('sit').catch(() => null);
  if (f && !roamBusy && !perch && S.mode === 'idle' && !S.activity) await roamUp(t, f);
}

// ---------- roaming: hop onto the window you're using, sit on its title bar, hop back down ----------
/** True while a hop up or down is in flight. */
export let roamBusy = false;
let perch = null;
/** She was picked up: she is no longer sitting on that window. */
export function forgetPerch() { if (perch) window.pet.perchOff(); perch = null; }
/** True while she sits on a window. */
export const isPerched = () => !!perch;
// The window she sits on closed, minimized or maximized (main/roaming.js): hop down.
window.pet.onPerchLost(() => { if (perch && !roamBusy) roamDown(); });
/** From hanging: pull herself up onto that window's title bar, if there is room above it. */
export async function climbOnto(f) {
  if (roamBusy || f.y < 380 || f.w < 360) return false;
  await roamUp(now(), f);
  return true;
}
/** Hops onto window `known` (or the one in front) and sits on its title bar for `stay` seconds. True if she did. */
export async function roamUp(t, known = null, stay = 0) {
  roamBusy = true;
  try {
    const f = known || await window.pet.foreground();
    // Only real, floating windows with room above them (not maximized/fullscreen, not ourselves).
    if (!f || f.own || f.maximized || f.fullscreen || f.w < 360 || f.y < 380) return false;
    const fx = f.x + 80 + Math.random() * (f.w - 160);
    setEmotion('happy', 3);
    if (S.mode === 'walk') setMode('idle');
    await hop();
    // With a sitting clip she sits on the bar with her legs over the edge: the window goes lower so they fit.
    const sits = !!rig.hasClip?.('perch');
    S.perched = sits;
    // She rides along when the window is dragged (main/roaming.js follows it by its handle).
    await window.pet.hopTo(fx, f.y + 4 + (sits ? LEDGE_PX : 0), { minX: f.x + 40, maxX: f.x + f.w - 40, hwnd: f.hwnd });
    const fg = await window.pet.foreground().catch(() => null);
    perch = { hwnd: f.hwnd, fg: fg?.hwnd, until: t + (stay || 25 + Math.random() * 45) };
    return true;
  } finally { roamBusy = false; }
}
/** Hops along the taskbar so she lands at screen x = fx (DIP). */
export async function hopGround(fx) {
  roamBusy = true;
  try { await hop(); await window.pet.hopGround(fx); } finally { roamBusy = false; }
}
export async function roamDown() {
  roamBusy = true; perch = null;
  try { await hop(); S.perched = false; await window.pet.hopDown(); } finally { roamBusy = false; }
}
// Crouch and spring with the hop clip so she leaves the ground as the window starts its arc.
async function hop() {
  const tm = rig.hopTiming?.(0.68);
  if (!tm) { hopInPlace(); return; }
  S.oneShot = 'hop'; S.oneShotUntil = now() + tm.dur - 0.1;
  await wait(tm.lead * 1000);
}
// The user went to another window → get off this one. (When it is moved she rides along, see roamUp.)
async function checkPerch() {
  const f = await window.pet.foreground();
  if (!perch) return;
  if (!f || f.own) return;
  if (f.hwnd !== perch.hwnd && f.hwnd !== perch.fg) roamDown(); // (fg: the window that was in front when she climbed up)
}

// ---------- mischief: small, harmless pranks every few minutes ----------
const MISCHIEF_GAP = { off: null, rare: [600, 1200], sometimes: [240, 600], often: [60, 180] };
function mischiefGap() {
  const g = MISCHIEF_GAP[cfg.mischief ?? 'sometimes'];
  return g ? g[0] + Math.random() * (g[1] - g[0]) : Infinity;
}
let nextMischief = now() + mischiefGap();
const MISCHIEF_LINES = {
  tab: { en: 'Oops, I switched your tab. Totally an accident.', id: 'Hehe, tab-nya aku pindahin~ Gak sengaja kok.' },
  nudge: { en: 'Your window was too far away. I pulled it closer.', id: 'Hmph, jendelanya kejauhan. Aku tarik dikit ya.' },
  cursor: { en: "Mine now! ...Fine, you can have it back.", id: 'Kursornya aku pinjem bentar! ...Nih, balikin.' },
};
async function mischief(t) {
  nextMischief = t + mischiefGap();
  if (S.focus.phase === 'focus' || S.chatOpen || S.busy || S.listening || S.mode === 'sleep') return;
  const f = await window.pet.foreground();
  if (!f || f.fullscreen || f.own) return; // never during games/videos in fullscreen
  const kinds = [];
  if (f.browser) kinds.push('tab');
  if (!f.maximized) kinds.push('nudge');
  if (cursor.idle > 3) kinds.push('cursor'); // only grab the pointer when you're not moving it
  if (!kinds.length) return;
  const k = pick(kinds);
  setEmotion('happy', 5); hopInPlace();
  if (!(await window.pet.mischief(k))) return;
  const line = MISCHIEF_LINES[k][pick(cfg.languages || ['en'])] || MISCHIEF_LINES[k].en;
  if (S.speak) speak(line).catch(() => {}); else say(line);
}

// ---------- the other character's page (duo.js) ----------
let goal = null, nextFidget = now() + 12;
/** Walks until the window's left edge is at screen x. */
export function goTo(x) { if (Math.abs(x - screenX) < 14) return; goal = x; walkDir = Math.sign(x - screenX); if (S.mode !== 'walk') { walkCarry = 0; setMode('walk', 30); } }
function friendThink(t) {
  if (S.emotion !== 'neutral' && t > S.emotionUntil) S.emotion = 'neutral';
  if (goal !== null && S.mode === 'walk' && (goal - screenX) * walkDir < 16) { goal = null; setMode('idle'); }
  if (S.modeUntil && t > S.modeUntil) { goal = null; setMode('idle'); }
  if (tickActivity(t) || S.dragging || S.mode !== 'idle' || t < nextFidget) return;
  nextFidget = t + 14 + Math.random() * 20;
  if (S.actFacing === null && !S.oneShot) playOnce(pick(IDLE_FIDGETS));
}

// ---------- walking ----------
/** Walks in from past the side of the screen (dir 1: rightward from the left edge), back into view. */
export function walkIn(dir) {
  walkDir = dir; walkCarry = 0;
  if (cfg.perfLog) console.log('[walk-in] from the', dir > 0 ? 'left' : 'right', 'edge at x', screenX);
  setMode('walk', 0.5 + (180 + Math.random() * 160) / WALK_SPEED);
}
// She turns round a little before the edge of the screen, so she slows down in front of it, not against it.
const BRAKE = 45;
/**
 * Moves the window dx px (the loop's walking speed for this frame). It can only move in whole pixels, so the rest
 * is carried over to the next frame (and frames that pass while a move is still in flight are not lost).
 */
let walkCarry = 0;
export async function walkStep(dx0) {
  if (!dx0) { walkCarry = 0; return; }
  walkCarry += dx0;
  if (S.mode === 'walk' && S.walkV * walkDir > 0 && !cfg.friend) {
    const left = screen.availLeft - innerWidth * 0.25, right = screen.availLeft + screen.availWidth - innerWidth * 0.75;
    if (walkDir > 0 ? screenX > right - BRAKE : screenX < left + BRAKE) walkDir = -walkDir;
  }
  const dx = Math.trunc(walkCarry);
  if (walkPending || !dx) return;
  walkPending = true; walkCarry -= dx;
  try {
    const edge = await window.pet.walk(dx);
    if (edge && S.mode === 'walk' && edge === Math.sign(walkDir)) { walkDir = -edge; walkCarry = 0; } // the end of the ledge
  } finally { walkPending = false; }
}
