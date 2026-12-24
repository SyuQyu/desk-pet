/**
 * The other character is over (main/friend.js): what the two of them do together. In the pet's own page this directs
 * both: who says what when (duo-lines.js), facing each other while they talk, and joining in when the pet sits down
 * with something. In the friend's page it only carries out what it is told.
 */
import { cfg } from './config.js';
import { now, pick, wait } from './util.js';
import { S, setMode, setEmotion, gesture } from './state.js';
import { say, hideBubble } from './bubble.js';
import { hide, show, glitchIn, glitchOut } from './glitch.js';
import { TALKS, POKED } from './duo-lines.js';
import { joinIn, endActivity, chatty } from './activities.js';
import { goTo } from './behavior.js';

const lang = () => pick(cfg.languages || ['en']);
const HEAD_Y = () => innerHeight - 50 - 300; // about where a face is

// ---------- the friend's page ----------
/** Walks in from the side of the screen (the window waits just past it), or appears out of a glitch right there. */
async function arrive(c) {
  if (c.how === 'walk') {
    show();
    await wait(150); // the window has moved past the edge
    goTo(c.x);
    for (let i = 0; i < 100 && S.mode === 'walk'; i++) await wait(100);
    await wait(250);
  } else { glitchIn(950); await wait(1150); }
  setEmotion('happy', 5); gesture('greet');
}
function obey(c) {
  if (c.do === 'arrive') arrive(c);
  else if (c.do === 'say') { setEmotion(c.emotion || 'neutral', 5); say(c.text, { ms: c.ms }); }
  else if (c.do === 'hush') hideBubble();
  else if (c.do === 'face') { if (S.activity) return; S.actFacing = c.to; S.lookAt = c.to === null ? null : { x: innerWidth / 2 + Math.sign(c.to) * 172, y: HEAD_Y() }; }
  else if (c.do === 'walk') { if (!S.dragging && !S.activity) goTo(c.x); }
  else if (c.do === 'act') joinIn(c.kind, c);
  else if (c.do === 'stop') endActivity('stop');
  else if (c.do === 'leave') { hideBubble(); glitchOut(850); }
}

// ---------- the pet's page ----------
let friend = { here: false, side: -1, name: '' }, nextTalk = Infinity, talking = false, with_ = null;
const tell = (c) => window.pet.friendCmd(c);
const mine = cfg.characterKey === 'male' ? 'r' : 'h';
const last = [];
async function talk(when) {
  const fit = TALKS.filter((t) => t.when === when), fresh = fit.filter((t) => !last.includes(t)), t = pick(fresh.length ? fresh : fit);
  if (!t || talking) return false;
  last.push(t); if (last.length > 9) last.shift();
  talking = true;
  const l = lang() === 'id' ? 3 : 2, free = !S.activity;
  if (free) { S.duo = true; S.actFacing = friend.side * 0.6; S.lookAt = { x: innerWidth / 2 + friend.side * 172, y: HEAD_Y() }; tell({ do: 'face', to: -friend.side * 0.6 }); await wait(500); }
  for (const turn of t.turns) {
    if (!friend.here || !chatty() || S.dragging) break;
    const ms = 1300 + turn[l].length * 62, own = turn[0] === mine;
    if (own) { tell({ do: 'hush' }); setEmotion(turn[1], 5); say(turn[l], { ms }); } else { hideBubble(); tell({ do: 'say', text: turn[l], emotion: turn[1], ms }); }
    await wait(ms);
  }
  if (free) { S.duo = false; if (!S.activity) { S.actFacing = null; S.lookAt = null; } tell({ do: 'face', to: null }); }
  talking = false; nextTalk = now() + 45 + Math.random() * 70;
  return true;
}
// She sits down with something: the other one joins, with the same or with something of their own.
const JOIN = { coffee: ['coffee', 'snack'], laptop: ['laptop', 'read'], pc: ['pc', 'snack', 'phone'], phone: ['phone', 'read'], read: ['read', 'coffee'], snack: ['snack', 'coffee'], guitar: ['music', 'snack'], music: ['music', 'guitar'] };
async function together() {
  const kind = S.activity;
  if (kind === with_) return;
  with_ = kind;
  if (!kind) { tell({ do: 'stop' }); return; }
  if (kind === 'bed') { tell({ do: 'leave' }); return; } // good night
  await wait(900 + Math.random() * 1500);
  if (S.activity !== kind || !friend.here) return;
  if (kind === 'tv') {
    const at = S.lookAt || { x: innerWidth / 2, y: HEAD_Y() }, behind = Math.sign(S.actFacing || 1) === friend.side && Math.abs(S.actFacing || 0) < 1; // on the far side of the little TV
    if (behind) tell({ do: 'act', kind: 'snack', secs: 200 });
    else tell({ do: 'act', kind: 'tv', secs: 420, facing: S.actFacing, look: { x: at.x - friend.side * 172, y: at.y } });
  } else if (JOIN[kind]) tell({ do: 'act', kind: pick(JOIN[kind]), secs: 420 });
  nextTalk = Math.min(nextTalk, now() + 9 + Math.random() * 14);
}
/** Called every frame by behavior.js. */
export function tickDuo(t) {
  if (!friend.here) return;
  if (S.activity !== with_) together();
  if (t < nextTalk || talking) return;
  if (!chatty() || S.focus.phase === 'focus' || S.mode === 'walk' || S.mode === 'sleep' || S.perched || S.dragging) { nextTalk = t + 4; return; }
  const h = new Date().getHours();
  talk(S.activity && TALKS.some((x) => x.when === S.activity) && Math.random() < 0.7 ? S.activity : (h >= 23 || h < 4) && Math.random() < 0.3 ? 'late' : 'any');
}
export const friendHere = () => friend.here;

if (cfg.friend) {
  hide(); // seen only once it arrives
  S.quiet = true; // never a word of its own: the pet's page speaks for both
  window.pet.onCmd(obey);
  setTimeout(() => window.pet.ready(), 300); // the first frames are drawn
} else {
  window.pet.onFriend((f) => {
    if (f.poked) { if (friend.here && !talking && chatty() && Math.random() < 0.35) { setEmotion('annoyed', 4); say(pick(POKED[lang()] || POKED.en)); } return; }
    if (f.calling) { // calls out while the other one gets ready, and stays where she is
      if (chatty()) { gesture('callout'); S.duo = true; setTimeout(() => { if (!friend.here && !talking) S.duo = false; }, 12000); }
      return;
    }
    if (f.bye) { (S.mode === 'sleep' ? Promise.resolve() : talk('leave')).finally(() => tell({ do: 'leave' })); return; }
    const came = f.here && !friend.here;
    if (came && S.mode === 'walk') setMode('idle'); // stops to greet them
    friend = f; S.friend = f.here ? f.side : 0;
    if (came) { with_ = null; talking = false; nextTalk = Infinity;
      const watch = f.wait > 1500 && !S.activity && S.mode !== 'sleep'; // sees them come walking
      if (!S.activity) S.duo = true;
      if (watch) { S.actFacing = f.side * 0.45; S.lookAt = { x: innerWidth / 2 + f.side * 400, y: HEAD_Y() }; }
      setTimeout(async () => {
        S.duo = false;
        if (watch && !S.activity) { S.actFacing = null; S.lookAt = null; }
        if (S.activity || !(await talk('arrive'))) nextTalk = now() + 12;
      }, 1600 + (f.wait || 0));
    }
    if (!f.here) { talking = false; S.duo = false; with_ = null; if (!S.activity) { S.actFacing = null; S.lookAt = null; } }
  });
}
