/**
 * Activities: things she does on the desktop besides walking about, on her own or when asked (pet_activity):
 *   tv          sit on her pouf and watch the video open on screen with the user, or her own tiny TV, reacting
 *   bed         lie down on her bed (and doze off there when the user is away)
 *   peek        peek out from a bottom corner of the screen, upside down from the top edge, or from behind a window
 *   sit_window  hop onto the user's window and sit on it, riding along when it is moved (behavior.js roamUp)
 *   laptop, phone, pc  sit down with her laptop on her lap, on her phone, or play a game at her desk
 *   read, coffee, snack, guitar  the same with a book, a mug, popcorn or a small guitar; music: headphones on, swaying
 *   glitch      a digital flicker (glitch.js)
 * And she changes clothes here (outfits.js), with a flicker while it happens.
 * One runs at a time. Being picked up ends it; a poke gets a reaction. Main's side: main/activities.js.
 */
import { cfg } from './config.js';
import { now, pick, wait } from './util.js';
import { PX, root } from './stage.js';
import { S, rig, setMode, setEmotion, playOnce, gesture } from './state.js';
import { say, onSay } from './bubble.js';
import { glitch, setClip } from './glitch.js';
import { showProp, floatNotes, coverBed, flickTv, TV_SEAT, TV_LOOK, POUF_TOP, BED_TOP, BED_FACING, SCREENS } from './props.js';
import { OUTFITS, prepare, wearing, outfitFor, wearHeadphones } from './outfits.js';
import { cursor } from './pointer.js';
import { roamUp, roamDown, isPerched, hopGround, walkIn } from './behavior.js';
import { closeChat, asking } from './chat.js';
import { QUIET } from './listen.js';
import { isFidget } from './rig-vrm.js';

const act = { kind: null, token: 0, since: 0, until: Infinity, next: 0, data: {} };
/** The activity going on now, or null. */
export const activity = () => act.kind;

const lang = () => pick(cfg.languages || ['en']);
const line = (set, vars = {}) => {
  const l = pick(set[lang()] || set.en);
  return l.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
};
// World units (z = 0) to window px.
const px = (v) => ({ x: innerWidth / 2 + v.x / PX, y: innerHeight - 50 - v.y / PX });
const free = () => !S.meeting && !S.quiet && idleNow();
/** Free to say something of her own. */
export const chatty = () => free();
// The same, also while the user is in a call: she may sit down with something quiet then, only without a word.
const idleNow = () => !S.meeting && !S.busy && !S.talking && !S.speaking && !asking && !S.chatOpen && !S.listening;

function begin(kind, secs = 0) {
  act.kind = kind; S.activity = kind; act.token++;
  act.since = now(); act.until = secs ? now() + secs : Infinity; act.next = now() + 10 + Math.random() * 10; act.data = {};
  S.actMoving = now() + 1.2;
  return act.token;
}
function resetPose() {
  Object.assign(S, { pose: null, slide: 0, slideTo: 0, slideX: 0, slideY: 0, peekDir: 0, peekOut: 0, seatLift: 0, lean: 0, flip: false, rootY: 0, rootX: 0, rootScale: 1, actFacing: null, lookAt: null });
  S.actMoving = now() + 1.2;
  applyClip(null);
  for (const p of ['tv', 'pouf', 'bed', 'notes', ...Object.keys(DEVICES)]) showProp(p, false);
  wearHeadphones(false); S.groove = 0;
}
// Sitting down on something `top` high and standing up again: she leans forward over her feet on the way, as
// anyone does. Each step checks that nothing else has started meanwhile; false if it has.
async function steps(tok, list) {
  for (const [pose, ms] of list) {
    if (tok !== act.token) return false;
    S.pose = pose; S.actMoving = now() + ms / 1000 + 1.2;
    await wait(ms);
  }
  return tok === act.token;
}
const sitDown = (tok, top) => { S.seatLift = top; return steps(tok, [['crouch', 230], ['sit', 600]]); };
const standUp = (tok) => steps(tok, [['crouch', 250], [null, 380]]);

// ---------- clipping (peeking) ----------
let clip = null;
function applyClip(c) {
  clip = c;
  if (!c) { setClip(''); return; }
  const W = innerWidth, H = innerHeight;
  if (c.show) {
    const r = c.show;
    setClip(`inset(${Math.max(0, r.y)}px ${Math.max(0, W - r.x - r.w)}px ${Math.max(0, H - r.y - r.h)}px ${Math.max(0, r.x)}px)`);
  } else {
    const { x, y, w, h } = c.hide;
    setClip(`path(evenodd, "M0 0 H${W} V${H} H0 Z M${x} ${y} H${x + w} V${y + h} H${x} Z")`);
  }
}
/** True where she is clipped away (a click there goes through to whatever is underneath). */
export function hiddenAt(x, y) {
  if (!clip) return false;
  const r = clip.show || clip.hide, inside = x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
  return clip.show ? !inside : inside;
}

// ---------- ending ----------
/** Ends the current activity. why: 'drag' (picked up: leave the window where it is), 'caught', 'stop', 'wake'... */
// Ending takes a while (creeping back behind the edge, getting out of bed) and puts everything away at the end.
// Whatever comes next waits for that (clearStage, tickActivity): started in between, it would have its own bed or
// TV put away under it.
let ending = null;
export function endActivity(why = 'done') {
  if (!act.kind) {
    // Picked up while she is getting out of bed or off the pouf: no more of that.
    if (why === 'drag' && ending && S.pose) { act.token++; coverBed(0); resetPose(); }
    return ending || Promise.resolve();
  }
  const p = finish(why).catch((e) => console.error('[activity]', e)).finally(() => { if (ending === p) ending = null; });
  return (ending = p);
}
async function finish(why) {
  const kind = act.kind;
  act.kind = null; S.activity = null;
  const tok = ++act.token;
  if (kind === 'peek') {
    if (why === 'drag') { resetPose(); window.pet.peekEnd(true); return; }
    S.peekOut = 0; S.slideTo = 1; // creeps back behind the edge
    await wait(700);
    root.visible = false;
    resetPose();
    const back = await window.pet.peekEnd(false).catch(() => null);
    root.visible = true;
    if (back?.enter) walkIn(back.enter); // and walks back in from the nearest side of the screen
    return;
  }
  if (why === 'drag') { if (S.mode === 'sleep') setMode('idle'); coverBed(0); resetPose(); return; }
  if (kind === 'bed') {
    if (S.mode === 'sleep') setMode('idle');
    // Throws the blanket back, pushes herself up, sits on the edge rubbing her eyes for a moment, then stands up.
    const slow = why !== 'switch';
    coverBed(0);
    if (S.pose === 'lie') {
      if (!(await steps(tok, [['lie', 420], ['prop', 520]]))) return;
      if (!(await steps(tok, slow ? [['sit', 480], ['drowsy', 1900], ['sit', 420]] : [['sit', 520]]))) return;
    }
    if (!(await standUp(tok))) return;
    resetPose();
    if (slow) { await wait(500); if (tok === act.token && S.mode === 'idle') playOnce(Math.random() < 0.6 ? 'stretch' : 'yawn'); }
    return;
  }
  if (DEVICES[kind] && S.pose && S.pose === DEVICES[kind].pose) { // puts it away first
    showProp(kind, false); showProp('notes', false); wearHeadphones(false); S.lookAt = null;
    if (!(await steps(tok, [['sit', 420]]))) return;
  }
  if (S.pose === 'sit') { if (!(await standUp(tok))) return; }
  resetPose();
}
// Makes room for a new activity: ends the old one, hops off a window, wakes up.
async function clearStage() {
  if (act.kind || ending) await endActivity('switch');
  if (isPerched()) await roamDown();
  if (S.mode === 'sleep' || S.mode === 'walk' || S.mode === 'wave') setMode('idle');
}
// Moves that take her somewhere (peek, sit on a window) wait until her reply is said, then close the chat box.
async function whenFree() {
  for (let i = 0; i < 120 && (S.busy || S.talking || S.speaking || asking); i++) await wait(250);
  await wait(700);
  if (S.chatOpen) { closeChat(); await wait(250); }
}

// ---------- watching TV ----------
const TV_LINES = {
  happy: { en: ['Hehe, that was cute!', 'Shh, this is the good part!', 'Okay, okay, this is actually fun.'], id: ['Hehe, lucu banget!', 'Ssst, bagian serunya nih!', 'Oke, oke, ini seru juga sih.'] },
  surprised: { en: ['Wait, what?!', 'Eh?! Did you see that?!'], id: ['Eh?! Kok gitu?!', 'Hah?! Kamu liat itu nggak?!'] },
  sad: { en: ['Aww... that\'s kind of sad.', 'D-don\'t look at me, I\'m not crying!'], id: ['Huhu... sedih...', 'J-jangan liatin aku, aku nggak nangis!'] },
  thinking: { en: ['Hmm... I think I know how this ends.', 'Hmm, who\'s that again?'], id: ['Hmm... kayaknya aku tau endingnya.', 'Hmm, itu siapa ya?'] },
  shy: { en: ['W-why are you looking at me? Watch the screen!'], id: ['K-kenapa liatin aku? Liat layarnya dong!'] },
};
const TITLE_LINES = { en: ['"{title}"... not a bad pick, I guess.', 'So we\'re watching "{title}"? Fine, I\'ll stay.'], id: ['"{title}"... boleh juga seleramu.', 'Nonton "{title}" ya? Ya udah, aku temenin.'] };
const TV_OWN = { en: ['Eh, the channel changed by itself?!'], id: ['Eh, channelnya ganti sendiri?!'] };
const TV_START = { en: ['Move over, I\'m watching too.', 'Ooh, what are we watching?'], id: ['Geser dikit, aku ikut nonton.', 'Ooh, nonton apa nih? Ikutan!'] };
const TV_DONE = { en: ['Okay, that\'s enough TV for me.'], id: ['Udah ah, capek nonton.'] };
const TV_GONE = { en: ['Huh, it\'s over already?'], id: ['Yah, udahan videonya?'] };

// Turns to the screen first; then the pouf pops up behind her and she sits down on it.
async function takeSeat(tok) {
  await wait(420);
  if (tok !== act.token) return;
  showProp('pouf');
  await wait(260);
  await sitDown(tok, POUF_TOP);
}
async function startTv({ auto } = {}) {
  S.asked = !auto;
  await clearStage();
  const v = await window.pet.videoWindow().catch(() => null);
  if (v) {
    // A window, not maximized: sit beside it on the taskbar, turned toward it. Full screen: turn round to watch.
    const big = v.fullscreen || v.maximized;
    const me = screenX + innerWidth / 2, left = screen.availLeft, right = left + screen.availWidth;
    if (!big) {
      const fx = v.x + v.w + 120 < right - 40 ? v.x + v.w + 120 : v.x - 120 > left + 40 ? v.x - 120 : null;
      if (fx !== null && Math.abs(fx - me) > 40) await hopGround(fx);
    }
    const tok = begin('tv', auto ? 150 + Math.random() * 150 : 180 + Math.random() * 180);
    const cx = v.x + v.w / 2 - screenX, cy = v.y + v.h / 2 - screenY;
    const dx = cx - innerWidth / 2;
    if (big || Math.abs(dx) < 140) { S.actFacing = (dx >= 0 ? 1 : -1) * 2.2; S.lookAt = { x: innerWidth / 2, y: Math.min(cy, innerHeight * 0.36 - 200) }; }
    else { S.actFacing = Math.sign(dx) * 0.8; S.lookAt = { x: cx, y: cy }; }
    act.data = { title: v.title, video: true, checkAt: now() + 30 };
    takeSeat(tok);
    setEmotion('happy', 4);
    if (auto && free()) setTimeout(() => { if (tok === act.token) say(line(TV_START), { ms: 3500 }); }, 900);
    return `She sat down on her pouf and is watching ${v.title ? `"${v.title}"` : 'the video'} (open on the screen) with the user, reacting now and then.`;
  }
  const tok = begin('tv', auto ? 50 + Math.random() * 80 : 150 + Math.random() * 150);
  S.rootX = TV_SEAT.x; S.actFacing = TV_SEAT.facing; showProp('tv');
  takeSeat(tok);
  S.lookAt = px(TV_LOOK);
  act.data = { video: false };
  setEmotion('happy', 4);
  return 'No video is open on the screen, so she put out her own tiny TV and sat down in front of it to watch cartoons.';
}
/** The other character sits down along with her (duo.js): at the same screen, or with something of their own. */
export async function joinIn(kind, { secs = 300, facing = 0.4, look = null } = {}) {
  if (!rig.hasPoses) return;
  if (kind !== 'tv') { await startDevice(kind, { auto: true }); act.until = now() + secs; return; }
  await clearStage();
  const tok = begin('tv', secs);
  act.data = { video: false };
  S.actFacing = facing; S.lookAt = look;
  takeSeat(tok);
}
async function tickTv(t) {
  // Dozed off in front of it: her own TV once you're away; a real video only after 20 minutes without you.
  if (!cfg.friend && cursor.idle >= (act.data.video ? 20 * 60 : cfg.sleepAfterSec ?? 120) && !S.chatOpen) { await startBed({ auto: true, sleep: true }); return; }
  if (t > act.until) { await endActivity('done'); if (free()) say(line(TV_DONE), { ms: 3000 }); return; }
  if (act.data.video && t > act.data.checkAt) { // still playing?
    act.data.checkAt = t + 30;
    const tok = act.token;
    const v = await window.pet.videoWindow().catch(() => null);
    if (tok === act.token && !v) { await endActivity('done'); if (free()) say(line(TV_GONE), { ms: 3000 }); }
    return;
  }
  if (t < act.next) return;
  act.next = t + 20 + Math.random() * 30;
  if (!free()) return;
  // Reactions are only shown, never spoken: she doesn't talk over the video.
  const r = Math.random();
  if (act.data.title && !act.data.titled && r < 0.3) { act.data.titled = true; setEmotion('thinking', 4); say(line(TITLE_LINES, { title: act.data.title }), { ms: 4500 }); return; }
  if (!act.data.video && r < 0.2) { flickTv(); setEmotion('surprised', 3); say(line(TV_OWN), { ms: 3000 }); return; }
  const mood = pick(['happy', 'happy', 'surprised', 'sad', 'thinking', 'shy']);
  setEmotion(mood, 5);
  if (Math.random() < 0.65) say(line(TV_LINES[mood]), { ms: 3500 });
}

// ---------- laptop, phone, PC ----------
const DEVICES = {
  laptop: { pose: 'laptop', x: 0, facing: 0.42, moods: ['thinking', 'thinking', 'happy', 'annoyed'], what: 'She sat down on her pouf with her laptop on her lap and is typing away.',
    start: { en: ['Laptop time. Don\'t peek at my screen!'], id: ['Buka laptop dulu. Jangan ngintip layarku ya!'] },
    lines: { en: ['Hmm, who wrote this code... oh. Me.', 'Just one more tab. I have forty.', 'It works! ...I don\'t know why.', 'We\'re both working now. Teamwork, sort of.'], id: ['Hmm, siapa sih yang nulis kode ini... oh. Aku.', 'Satu tab lagi. Udah ada empat puluh.', 'Eh jalan! ...nggak tau kenapa.', 'Kita sama-sama kerja nih. Kompak, dikit.'] },
    done: { en: ['Okay, laptop closed. My eyes hurt.'], id: ['Udah ah, tutup laptop. Mataku pegel.'] }, poke: { en: 'Hey, I\'m typing here!', id: 'Ih, lagi ngetik nih!' } },
  phone: { pose: 'phone', x: 0, facing: 0.3, moods: ['happy', 'happy', 'shy', 'surprised', 'thinking'], what: 'She sat down on her pouf and is scrolling on her phone.',
    start: { en: ['Five minutes of phone. Five. I promise.'], id: ['Main HP lima menit doang. Janji.'] },
    lines: { en: ['Pfft, look at this cat.', 'Scrolling is a skill, okay?', 'W-wait, who liked my photo?!', 'Eh, how is it that late already?'], id: ['Pfft, liat deh kucing ini.', 'Scrolling itu bakat, tau.', 'E-eh, siapa yang nge-like fotoku?!', 'Lho, kok udah jam segini?'] },
    done: { en: ['Okay, phone down. That was not five minutes.'], id: ['Udah, taruh HP. Itu bukan lima menit sih.'] }, poke: { en: 'Wait, I\'m in the middle of a video!', id: 'Bentar, lagi seru videonya!' } },
  pc: { pose: 'desk', x: -0.2, facing: 1.2, moods: ['happy', 'surprised', 'annoyed', 'annoyed', 'thinking'], what: 'She sat down at her little desk, put on her headphones and is playing a game on her PC.',
    start: { en: ['One round. Watch and learn.'], id: ['Satu ronde doang. Liat dan pelajari.'] },
    lines: { en: ['I did press jump! The game is lagging!', 'New high score! ...did you see that?', 'No no no no-- ugh.', 'Shh, final boss.'], id: ['Aku udah pencet lompat! Gamenya yang lag!', 'Rekor baru! ...kamu liat kan?', 'Jangan jangan jangan-- yah.', 'Ssst, lagi lawan bos.'] },
    done: { en: ['Okay, enough gaming. I totally won.'], id: ['Udahan main gamenya. Aku menang kok.'] }, poke: { en: 'Not now, I can\'t pause this!', id: 'Jangan sekarang, ini nggak bisa di-pause!' } },
};
Object.assign(DEVICES, {
  read: { pose: 'read', x: 0, facing: 0.32, moods: ['thinking', 'thinking', 'happy', 'surprised', 'shy'], what: 'She sat down on her pouf and is reading a book.',
    start: { en: ['Quiet time. I\'m at a good chapter.'], id: ['Mau baca dulu. Lagi di bab yang seru.'] },
    lines: { en: ['Wait, HE was the villain?!', 'One more chapter. Just one.', 'Hmm... that\'s actually a nice line.', 'N-no, it\'s not a romance novel!'], id: ['Lho, ternyata DIA penjahatnya?!', 'Satu bab lagi. Satu aja.', 'Hmm... kalimatnya bagus juga.', 'B-bukan novel romance kok!'] },
    done: { en: ['And... finished the chapter.'], id: ['Oke, satu bab kelar.'] }, poke: { en: 'Ah, now I lost my page!', id: 'Yah, halamannya jadi ketutup!' } },
  coffee: { pose: 'coffee', x: 0, facing: 0.22, moods: ['happy', 'happy', 'shy'], what: 'She sat down on her pouf with a mug of coffee and is sipping it.',
    start: { en: ['Coffee break. You should take one too.'], id: ['Ngopi dulu. Kamu juga dong.'] },
    lines: { en: ['Hot, hot, hot... okay, good now.', 'Have you had some water today?', 'Mmm. Nothing beats this.', 'If you get tired, that\'s allowed, you know.'], id: ['Panas, panas... oke, udah pas.', 'Kamu udah minum air belum hari ini?', 'Mmm. Nggak ada yang ngalahin ini.', 'Kalau capek ya istirahat, boleh kok.'] },
    done: { en: ['All gone. Back to it.'], id: ['Habis. Lanjut lagi yuk.'] }, poke: { en: 'Careful, I almost spilled it!', id: 'Awas, hampir tumpah nih!' } },
  snack: { pose: 'snack', x: 0, facing: 0.22, moods: ['happy', 'happy', 'surprised'], what: 'She sat down on her pouf with a bucket of popcorn and is munching away.',
    start: { en: ['Snack time. No, I\'m not sharing.'], id: ['Waktunya ngemil. Nggak, aku nggak bagi.'] },
    lines: { en: ['Nom.', 'Fine. You can have ONE.', 'Calories don\'t count if you\'re 3D.', 'Did you eat yet? Properly, I mean.'], id: ['Nyam.', 'Ya udah. Kamu boleh SATU.', 'Kalori nggak ngaruh kalau badannya 3D.', 'Kamu udah makan belum? Yang bener lho.'] },
    done: { en: ['Empty already? Who ate it all?!'], id: ['Kok udah habis? Siapa yang makan?!'] }, poke: { en: 'Hands off my popcorn!', id: 'Jangan sentuh popcornku!' } },
  guitar: { pose: 'guitar', x: -0.06, facing: 0.1, moods: ['happy', 'happy', 'shy', 'thinking'], notes: 1.02, what: 'She sat down on her pouf and is playing her little guitar (no sound, only notes floating up).',
    start: { en: ['D-don\'t laugh, I\'m still learning.'], id: ['J-jangan ketawa ya, aku masih belajar.'] },
    lines: { en: ['Was that a C or a G...?', 'This one\'s for you. I mean, for anyone!', 'La la la~', 'My fingers hurt. Worth it.'], id: ['Tadi itu C apa G ya...?', 'Yang ini buat kamu. E-eh, buat siapa aja!', 'La la la~', 'Jariku sakit. Tapi seru.'] },
    done: { en: ['Thank you, thank you. No autographs.'], id: ['Makasih, makasih. Nggak terima tanda tangan.'] }, poke: { en: 'You made me miss a chord!', id: 'Tuh kan, kuncinya jadi salah!' } },
  // Standing up, headphones on, moving along.
  music: { x: 0, facing: 0, moods: ['happy', 'happy', 'happy', 'shy'], notes: 1.42, what: 'She put on her headphones and is swaying to the music.',
    start: { en: ['Ooh, I like this one.'], id: ['Ooh, aku suka yang ini.'] },
    lines: { en: ['This part, this part!', 'Volume up a little?', 'Okay, your taste is not bad.', 'Hmm hm hmm~'], id: ['Bagian ini nih, bagian ini!', 'Gedein dikit dong.', 'Oke, seleramu lumayan.', 'Hmm hm hmm~'] },
    done: { en: ['Good playlist. I\'ll allow it.'], id: ['Playlist-nya oke. Aku izinin.'] }, poke: { en: 'Huh? I can\'t hear you!', id: 'Hah? Nggak kedengeran!' } },
});
// Joining in with what the user is doing.
const WITH_YOU = {
  code: { laptop: { en: ['You\'re coding? Fine, I\'ll work too.', 'Coding buddies. You fix yours, I\'ll break mine.'], id: ['Kamu lagi ngoding? Ya udah, aku ikut kerja.', 'Ngoding bareng yuk. Kamu benerin punyamu, aku rusakin punyaku.'] },
    coffee: { en: ['You code, I\'ll handle the coffee.'], id: ['Kamu yang ngoding, aku bagian ngopi.'] } },
  design: { laptop: { en: ['Making something pretty? Me too.'], id: ['Lagi bikin yang cakep-cakep? Aku juga ah.'] } },
  game: { pc: { en: ['You\'re playing without me? Fine, me too.'], id: ['Main game nggak ngajak? Ya udah, aku main sendiri.'] }, snack: { en: ['You play, I\'ll be the audience.'], id: ['Kamu main, aku yang nonton sambil ngemil.'] } },
};
const eye = SCREENS.pc.clone();
async function startDevice(kind, { auto } = {}) {
  if (!rig.hasPoses) return 'Failed: this character model can\'t sit down.';
  await clearStage();
  const d = DEVICES[kind], same = auto && WITH_YOU[S.around.work]?.[kind], opening = same || d.start; S.asked = !auto;
  const tok = begin(kind, auto && kind !== 'music' ? 70 + Math.random() * 90 : 180 + Math.random() * 180);
  S.rootX = d.x; S.actFacing = d.facing;
  if (kind === 'pc' || kind === 'music') { if (kind === 'pc') showProp('pc'); wearHeadphones(true); }
  setEmotion('happy', 4);
  if (kind === 'music') {
    S.groove = 1.7; floatNotes(d.notes); showProp('notes');
    if (auto && free()) setTimeout(() => { if (tok === act.token && free()) say(line(d.start), { ms: 3000 }); }, 1500);
    return d.what;
  }
  (async () => {
    await takeSeat(tok);
    if (tok !== act.token) return;
    showProp(kind); S.pose = d.pose; S.actMoving = now() + 1.5;
    if (d.notes) { floatNotes(d.notes); showProp('notes'); }
    await wait(700);
    if (tok === act.token) { root.updateMatrixWorld(true); if (SCREENS[kind]) S.lookAt = px(root.localToWorld(eye.copy(SCREENS[kind]))); if (free() && (auto || Math.random() < 0.5)) say(line(opening), { ms: 3500 }); }
  })();
  return d.what;
}
async function tickDevice(t) {
  const d = DEVICES[act.kind];
  // Listening to music you may sit still for a while: she stays up with you, as with a video.
  if (!cfg.selftestAct && !cfg.friend && cursor.idle >= (act.kind === 'music' && S.around.music ? 20 * 60 : cfg.sleepAfterSec ?? 120) && !S.chatOpen) { await startBed({ auto: true, sleep: true }); return; }
  if (t > act.until) { await endActivity('done'); if (free()) say(line(d.done), { ms: 3000 }); return; }
  if (t < act.next) return;
  act.next = t + 22 + Math.random() * 30;
  if (!free()) return;
  setEmotion(pick(d.moods), 4);
  if (Math.random() < 0.6) say(line(d.lines), { ms: 3500 });
}

// ---------- clothes ----------
const WEAR_LINES = { en: ['Ta-da! ...S-say something.', 'How do I look? Not that I care.', 'New outfit! Don\'t stare too long.'], id: ['Tadaa! ...N-ngomong sesuatu dong.', 'Gimana, cocok nggak? B-bukan berarti aku peduli.', 'Baju baru! Jangan diliatin lama-lama.'] };
const who = cfg.characterKey === 'male' ? 'male' : 'female';
let choosing = cfg.outfit?.[who] === 'auto';
let changes = 0, picked = false; // picked: the user chose these clothes since the app started
async function changeInto(name) {
  const mine = ++changes, putOn = await prepare(name);
  if (!putOn) return false;
  if (mine !== changes) return true; // asked for something else meanwhile
  glitch(900, 1.1); setEmotion('shy', 5); S.actMoving = now() + 2;
  await wait(320); // in the middle of the flicker
  putOn();
  return true;
}
async function changeOutfit(name) {
  const all = ['everyday', ...Object.keys(OUTFITS)];
  if (name === 'list') return `list ${who} ${wearing()}`;
  if (name === 'random') name = pick(all.filter((n) => n !== wearing() && n !== 'santa'));
  const auto = name === 'auto';
  if (auto) name = outfitFor();
  if (!all.includes(name)) return `Failed: ${cfg.name} has no "${name}" outfit. There are: ${all.join(', ')}.`;
  if (!(await changeInto(name))) return 'Failed: this character model has no clothes that can be changed.';
  choosing = auto; picked = !auto; before = null;
  window.pet.saveOutfit(auto ? 'auto' : name);
  return `wearing ${who} ${name}${auto ? ' auto' : ''}`;
}
// She picks by herself: looked at now and then, and only while she's free.
// Late at night she changes into her pajamas even if she doesn't pick her clothes by herself, unless you chose some for her;
// in the morning she's back in what she had on. Once a night she asks you to come to bed too.
const chosen = () => { const o = cfg.outfit?.[who]; return !!o && o !== 'auto' && o !== 'everyday'; };
let before = null, invited = '';
const NIGHT_LINES = { en: ['It\'s {h}, you know. Come on, let\'s sleep.', 'I\'m already in my pajamas. Your turn.', 'I\'m not waiting up for you! ...Okay, a little.'], id: ['Udah jam {h} lho. Tidur yuk.', 'Aku udah pake piyama nih. Giliran kamu.', 'Aku nggak nungguin kamu ya! ...Dikit sih.'] };
export async function nightClothes(d = new Date()) {
  if (cfg.selftestHour) d.setHours(Number(cfg.selftestHour));
  const h = d.getHours(), late = h >= 23 || h < 5;
  if (choosing || act.kind || ending || !free() || S.dragging || S.hanging || S.mode !== 'idle') return;
  if (late && !before && wearing() !== 'pajamas' && !chosen() && !picked) { const was = wearing(); if (await changeInto('pajamas')) before = was; }
  else if (!late && before) { const back = before; before = null; if (wearing() === 'pajamas') await changeInto(back); return; }
  const night = new Date(+d - 6 * 3600000).toDateString();
  if (late && h !== 23 && invited !== night && cursor.idle < 60) { invited = night; setTimeout(() => { if (free()) { setEmotion('shy', 5); say(line(NIGHT_LINES, { h: `${h}:${String(d.getMinutes()).padStart(2, '0')}` }), { ms: 5000 }); } }, 1500); }
}
setInterval(async () => {
  if (!choosing || act.kind || ending || !free() || S.dragging || S.hanging || S.mode !== 'idle') return;
  const name = outfitFor();
  if (name !== wearing() && (await changeInto(name)) && free()) setTimeout(() => { if (free()) say(line(WEAR_LINES), { ms: 3500 }); }, 900);
}, 60000);

// ---------- the bed ----------
const BED_LINES = {
  wake: { en: ['Mm... oh, you\'re back. I wasn\'t sleeping. Much.', 'Hwah... you\'re back? I was just resting my eyes!'], id: ['Mm... eh, kamu balik. Aku nggak tidur kok. Dikit doang.', 'Hwaa... udah balik? Aku cuma merem bentar!'] },
  done: { en: ['Hmm~ that was a nice rest.'], id: ['Hmm~ enak juga rebahan.'] },
  poke: { en: ['Hey! I\'m resting here!', 'Five more minutes...'], id: ['Ih! Lagi rebahan nih!', 'Lima menit lagi...'] },
  rude: { en: ['Hmph! Who wakes someone up like that?!'], id: ['Hmph! Masa bangunin orang gitu sih?!'] },
};
function fallAsleep() {
  setMode('sleep');
  if (!QUIET && free()) say('Zzz...', { ms: 0, typewriter: false });
}
/** Lie down on the bed. sleep: doze off right away. auto: she went on her own (the user is away). */
export async function startBed({ sleep, auto, rest } = {}) {
  if (!rig.hasPoses) return 'Failed: this character model can\'t lie down.';
  await clearStage();
  const tok = begin('bed', auto ? 0 : rest ? 40 + Math.random() * 60 : 150 + Math.random() * 150);
  // The bed comes up a step behind her; she sits down on the edge, leans over, lies down and pulls the blanket up.
  S.rootScale = 0.84; S.rootX = 0.13; S.actFacing = BED_FACING; showProp('bed');
  act.data = { nap: !!sleep && !auto, auto: !!auto, dozeAt: now() + 25 + Math.random() * 35 };
  await wait(520);
  if (tok !== act.token || !(await sitDown(tok, BED_TOP))) return 'Stopped.';
  if (!(await steps(tok, [['sit', 250], ['prop', 520], ['lie', 650]]))) return 'Stopped.';
  coverBed(1);
  if (sleep) setTimeout(() => { if (tok === act.token) fallAsleep(); }, 1300);
  return sleep ? 'She lay down on her bed and is falling asleep.' : 'She lay down on her bed to rest.';
}
async function tickBed(t) {
  if (S.mode === 'sleep') {
    // Went to bed because the user was away: wake up when they come back, and get up.
    if (!act.data.nap && cursor.idle < 2) {
      const tok = act.token;
      setMode('idle'); setEmotion('shy', 5);
      if (free()) say(line(BED_LINES.wake), { ms: 5000 });
      await wait(3000);
      if (tok === act.token) endActivity('wake');
      return;
    }
    if (act.data.nap && t > act.until && cursor.idle < 5) endActivity('wake');
    return;
  }
  if (!act.data.nap && t > act.data.dozeAt && cursor.idle > 15 && free()) { fallAsleep(); return; }
  if (t > act.until) { await endActivity('stop'); if (free()) say(line(BED_LINES.done), { ms: 3000 }); }
}

// ---------- peeking ----------
const PEEK_LINES = {
  caught: { en: ['E-eh! You saw me?!', 'I wasn\'t spying! I was... checking the edges!'], id: ['E-eh! Ketahuan?!', 'A-aku nggak ngintip kok! Cuma... ngecek pojokan!'] },
};
function where0() {
  const r = Math.random();
  if (r < 0.25) return 'top';
  return screenX + innerWidth / 2 > screen.availLeft + screen.availWidth / 2 ? 'right' : 'left';
}
// A side peek: she stands mostly past the edge and bends her upper body out (S.peekDir, S.peekOut; the rig
// does the bend), so only her head and a shoulder show. The mouse coming close makes her duck back behind
// the edge; once it has gone she peeks out again. Three ducks, or the mouse on her face, and she's done.
async function doPeek(where) {
  root.visible = false; // gone from here...
  const r = await window.pet.peekStart(where).catch(() => null);
  if (!r) { root.visible = true; return null; }
  const tok = begin('peek', 18 + Math.random() * 18);
  applyClip(r.clip);
  // ...and creeps out from behind the edge: starts hidden past it, slides into place.
  if (r.where === 'top') Object.assign(S, { slideX: 0, slideY: 260 * PX });
  else if (r.where === 'window-top') Object.assign(S, { slideX: 0, slideY: -150 * PX }); // rises from behind the window
  else Object.assign(S, { slideX: -r.lean * 230 * PX, slideY: 0 });
  S.slide = S.slideTo = 1;
  root.visible = true;
  setTimeout(() => { if (tok === act.token) S.slideTo = 0; }, 60);
  if (r.where === 'top') { S.flip = true; S.rootY = 1.68; S.pose = 'drag'; act.data.head = { x: innerWidth / 2, y: innerHeight - 70 }; }
  else if (r.where === 'window-top') { act.data.head = { x: innerWidth / 2, y: innerHeight - 50 - 1.45 / PX }; act.data.rise = true; act.data.ducks = 0; }
  else {
    S.actFacing = r.lean * 0.3; S.peekDir = r.lean;
    setTimeout(() => { if (tok === act.token) { S.peekOut = 1; S.lean = -r.lean * 0.1; } }, 800);
    act.data.head = { x: innerWidth / 2 + r.lean * 70, y: innerHeight - 50 - 1.35 / PX };
    act.data.side = true; act.data.ducks = 0;
  }
  setEmotion(pick(['shy', 'happy']), 40);
  act.data.where = r.where;
  return r;
}
async function startPeek({ where, auto } = {}) {
  if (S.hanging) return 'Failed: she is hanging from a window right now.';
  if (S.focus.phase === 'focus') return 'Failed: focus mode is on, so she stays put and doesn\'t play around.';
  where = where === 'window' || where === 'top' || where === 'left' || where === 'right' ? where : null;
  if (where === 'window') {
    const f = await window.pet.targetWindow('peek').catch(() => null);
    if (!f || f.maximized || f.fullscreen || f.h < 300 || f.w < 300 || f.y < 120) return 'Failed: there is no window she can hide behind (it needs one that is not maximized, not behind another window, at least 300 px tall, with room above it).';
  }
  const go = async () => {
    if (!auto) await whenFree();
    await clearStage();
    return doPeek(where || where0());
  };
  if (auto) { const r = await go(); return r ? 'ok' : 'Failed.'; }
  go();
  const at = { window: 'over the top edge of the window the user is using (hiding behind it)', top: 'upside down from the top edge of the screen', left: 'from behind the left edge of the screen', right: 'from behind the right edge of the screen' };
  return `She will peek out ${at[where] || 'from a corner of the screen'} right after this reply, and duck back when she's spotted.`;
}
async function tickPeek(t) {
  const d = act.data, h = d.head;
  const dist = h ? Math.hypot(cursor.x - h.x, cursor.y - h.y) : 1e9, moving = now() - (cursor.movedAt || 0) < 1;
  if ((d.side || d.rise) && d.ducked) { // hiding: peek out again once the mouse has gone
    if (t > d.outAt && dist > 200) {
      if (d.ducks >= 3) { endActivity('done'); return; }
      d.ducked = false; setEmotion(pick(['shy', 'happy']), 20); S.actMoving = now() + 0.8;
      if (d.rise) S.slideTo = 0; else { S.peekOut = 1; S.lean = -S.peekDir * 0.1; }
    }
    return;
  }
  if ((dist < 70 && moving) || (!d.side && !d.rise && dist < 90 && moving)) { // touched her face: caught
    if (t - act.since < 1.2) return;
    await endActivity('caught');
    setEmotion('surprised', 4);
    if (Math.random() < 0.7) say(line(PEEK_LINES.caught), { ms: 3500 });
    return;
  }
  if ((d.side || d.rise) && dist < 170 && moving) { // the mouse is coming: duck!
    d.ducked = true; d.ducks++; d.outAt = t + 2 + Math.random() * 2.5;
    if (d.rise) S.slideTo = 1; else { S.peekOut = 0; S.lean = 0; }
    setEmotion('surprised', 2); S.actMoving = now() + 0.8;
    return;
  }
  if (t > act.until) { S.peekOut = 0; S.lean = 0; await wait(600); endActivity('done'); }
}
window.pet.onPeekLost(() => { if (act.kind === 'peek') endActivity('lost'); });
// Anything she has to say comes out where it can be read: the bubble doesn't fit beside a peek.
onSay(() => { if (act.kind === 'peek') endActivity('talk'); });

// ---------- sitting on a window ----------
async function startSitWindow() {
  if (S.hanging) return 'Failed: she is hanging from a window right now.';
  if (S.focus.phase === 'focus') return 'Failed: focus mode is on, so she stays on the taskbar.';
  const f = await window.pet.targetWindow('sit').catch(() => null);
  if (!f) return 'Failed: no window to sit on: she needs one that is not maximized, not behind another window, and has room above it.';
  if (f.maximized || f.fullscreen) return `Failed: the ${f.title ? `"${f.title}"` : ''} window is maximized, so there is no room above it to sit. It works on a window that isn't maximized.`;
  if (f.y < 380 || f.w < 360) return 'Failed: that window is too close to the top of the screen (or too narrow) for her to sit on.';
  (async () => { await whenFree(); await clearStage(); console.log('[activity] sat on the window:', await roamUp(now(), f, 150 + Math.random() * 150), screenX, screenY); })();
  return `She is hopping up to sit on top of the ${f.title ? `"${f.title}" ` : ''}window right after this reply; she rides along if it is moved.`;
}

// ---------- glitch ----------
const GLITCH_LINES = { en: ['E-eh? Did I just glitch? Don\'t stare!', 'Bzzt... ahem. That never happened.'], id: ['E-eh? Barusan aku nge-glitch ya? Jangan diliatin!', 'Bzzt... ehem. Itu nggak terjadi ya.'] };
function doGlitch(big = true, talk = false) {
  glitch(big ? 1000 : 500, big ? 1.3 : 0.8);
  setEmotion('surprised', 3);
  if (talk && Math.random() < 0.5) setTimeout(() => { if (free()) say(line(GLITCH_LINES), { ms: 3500 }); }, 1100);
}

// ---------- pokes ----------
/** A poke during an activity. Returns true if the activity handled it. */
export function pokeActivity() {
  if (act.kind === 'bed') {
    if (S.mode === 'sleep') { setMode('idle'); setEmotion('annoyed', 4); say(line(BED_LINES.rude), { ms: 3500 }); setTimeout(() => endActivity('wake'), 1800); }
    else { setEmotion(pick(['annoyed', 'shy']), 3); say(line(BED_LINES.poke), { ms: 3000 }); }
    return true;
  }
  if (DEVICES[act.kind]) { setEmotion('annoyed', 3); say(DEVICES[act.kind].poke[lang() === 'id' ? 'id' : 'en'], { ms: 2500 }); return true; }
  if (act.kind === 'tv') { setEmotion('annoyed', 3); say(lang() === 'id' ? 'Ssst! Lagi seru!' : 'Shh! It\'s getting good!', { ms: 2500 }); return true; }
  if (act.kind === 'peek') { endActivity('caught').then(() => { setEmotion('surprised', 4); say(line(PEEK_LINES.caught), { ms: 3500 }); }); return true; }
  return false;
}

// ---------- every frame (behavior.js think) ----------
/** Runs the current activity's step. Returns true while one is going on (nothing else should be decided). */
export function tickActivity(t) {
  if (!act.kind) return !!ending;
  if (S.dragging || act.busy) return true;
  const step = DEVICES[act.kind] ? tickDevice : act.kind === 'tv' ? tickTv : act.kind === 'bed' ? tickBed : act.kind === 'peek' ? tickPeek : null;
  if (step) { act.busy = true; Promise.resolve(step(t)).catch((e) => console.error('[activity]', e)).finally(() => { act.busy = false; }); }
  return true;
}
// On her own (behavior.js picks one now and then). Returns true if she started it.
export function autoActivity(kind) {
  if (S.focus.phase === 'focus' || !idleNow()) return false;
  if (kind === 'tv') { startTv({ auto: true }); return true; }
  if (kind === 'bed') { if (!rig.hasPoses) return false; startBed({ rest: true }); return true; }
  if (DEVICES[kind]) { if (!rig.hasPoses) return false; startDevice(kind, { auto: true }); return true; }
  if (kind === 'peek') { startPeek({ auto: true, where: Math.random() < 0.2 ? 'window' : undefined }); return true; }
  if (kind === 'glitch') { doGlitch(false, true); return true; }
  return false;
}
/** Dozing off because the user is away: always in her bed. False only for a model that can't lie on it. */
let goingToBed = false; // from the decision until the activity has begun, so it isn't started twice
export function sleepInBed() {
  if (!rig.hasPoses) return false;
  if (!goingToBed) { goingToBed = true; startBed({ auto: true, sleep: true }).finally(() => { goingToBed = false; }); }
  return true;
}

// ---------- asked for (pet_activity tool) ----------
const MOVES = { stretch: 'stretch', yawn: 'yawn', look_around: 'lookaround' };
const GESTURES = { dance: ['dance', 'She is dancing (about 10 seconds).'], cheer: ['cheer', 'She is cheering with both arms up.'], bow: ['bow', 'She took a bow.'],
  invite: ['invite', 'She is holding out her hand to the user.'], beckon: ['beckon', 'She leaned in close and beckoned the user over.'], call_out: ['callout', 'She is calling out with her hands round her mouth.'] };
async function run(kind, opts = {}) {
  if (kind === 'watch_tv') return startTv();
  if (kind === 'bed') return startBed({ sleep: !!opts.sleep });
  if (DEVICES[kind]) return startDevice(kind);
  if (kind === 'outfit') return changeOutfit(String(opts.outfit || 'random'));
  if (kind === 'peek') return startPeek({ where: opts.where });
  if (kind === 'sit_window') return startSitWindow();
  if (kind === 'glitch') { doGlitch(true, false); return 'She glitched on purpose: a quick digital flicker (colour split, scanlines).'; }
  if (kind === 'wave') { await clearStage(); if (!gesture('greet')) setMode('wave', 2); return 'She waved.'; }
  if (GESTURES[kind]) { await clearStage(); return gesture(GESTURES[kind][0]) ? `${GESTURES[kind][1]}` : `Failed: this character has no ${kind} animation.`; }
  if (kind === 'shy') { await clearStage(); setEmotion('shy', 7); return 'She is fidgeting shyly.'; }
  if (MOVES[kind]) { await clearStage(); return playOnce(MOVES[kind]) ? `She did a ${kind.replace('_', ' ')}.` : `Failed: this character has no ${kind} animation.`; }
  if (kind === 'stop') {
    const was = act.kind || (isPerched() ? 'sitting on the window' : S.mode === 'sleep' ? 'sleeping' : isFidget(S.oneShot) ? 'dancing or posing' : null);
    if (act.kind) await endActivity('stop');
    else if (isPerched()) await roamDown();
    else if (S.mode === 'sleep') setMode('idle');
    if (isFidget(S.oneShot)) S.oneShot = null;
    return was ? `She stopped (${was === 'tv' ? 'watching TV' : was === 'bed' ? 'lying on the bed' : was === 'peek' ? 'peeking' : { read: 'reading', coffee: 'having coffee', snack: 'snacking', guitar: 'playing the guitar', music: 'listening to music', laptop: 'using her laptop', phone: 'using her phone', pc: 'playing on her PC' }[was] || was}) and is standing up again.` : 'She wasn\'t doing anything special; she is just standing there.';
  }
  return `Failed: unknown activity "${kind}".`;
}
window.pet.onActivity(async ({ id, activity: kind, ...opts }) => {
  let r;
  try { r = await run(kind, opts); } catch (e) { r = `Failed: ${e.message}`; }
  console.log('[activity]', kind, JSON.stringify(opts), '->', r);
  window.pet.activityDone(id, r);
});
