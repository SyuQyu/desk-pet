// Focus mode (Pomodoro), main process side.
// Phases: off → focus → break → off (or straight into the next focus when auto-start is on).
// While focusing the renderer keeps her calm (no mischief, roaming or unprompted lines), WhatsApp
// messages are held here and summarized at the break, and distraction apps get a gentle tease.
// Today's completed sessions are kept in <USER_DIR>/data/focus.json.
const fs = require('fs');
const path = require('path');

// PET_FOCUS_SECS_PER_MIN=2 makes a "25 minute" session last 50 s (testing only).
const MIN_MS = Number(process.env.PET_FOCUS_SECS_PER_MIN || 60) * 1000;
const NUDGE_EVERY_MS = 10000, NUDGE_COOLDOWN_MS = 3 * 60000;

const DEFAULTS = {
  minutes: 25, shortBreak: 5, longBreak: 15, longEvery: 4, autoStart: false,
  nudges: true, letThrough: [],
  distractions: ['steam', 'epicgameslauncher', 'riotclient', 'valorant', 'robloxplayerbeta', 'minecraft', 'genshin',
    'discord', 'youtube', 'tiktok', 'instagram', 'facebook', 'twitter', 'reddit', 'netflix'],
};

let ctx;           // { userDir, config(), name(), character(), emit(channel, payload), confirm(text, ms), releaseHeld(msgs), foreground(), changed() }
let st = { phase: 'off', startedAt: 0, endsAt: 0, minutes: 0, cycle: 0, long: false, lastEnd: 0 };
let phaseTimer = null, nudgeTimer = null, lastNudge = 0;
let held = [];

const cfg = () => ({ ...DEFAULTS, ...(ctx.config().focus || {}) });
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const statsFile = () => path.join(ctx.userDir, 'data', 'focus.json');

function readStats() {
  try { return JSON.parse(fs.readFileSync(statsFile(), 'utf8')); } catch { return { days: {} }; }
}
function today() { return readStats().days?.[dayKey()] || 0; }
function addToday() {
  const s = readStats();
  s.days = s.days || {};
  s.days[dayKey()] = (s.days[dayKey()] || 0) + 1;
  for (const k of Object.keys(s.days).sort().slice(0, -60)) delete s.days[k]; // keep two months
  fs.mkdirSync(path.dirname(statsFile()), { recursive: true });
  fs.writeFileSync(statsFile(), JSON.stringify(s, null, 1));
  return s.days[dayKey()];
}

// ---------- what she says (two characters, casual ID with a little EN) ----------
const male = () => ctx.character() === 'male';
const L = {
  start: (m) => (male()
    ? [`Oke, ${m} menit. Fokus. Aku diem kok.`, `${m} menit ya. Jangan buka yang aneh-aneh.`]
    : [`Oke, ${m} menit fokus! Aku diem deh... b-bukan karena disuruh ya.`, `${m} menit, mulai! Aku jagain, jangan kabur ya.`]),
  done: () => (male()
    ? ['Selesai. Lumayan juga kamu.', 'Satu sesi beres. Not bad.']
    : ['Yay, selesai! Kamu hebat... e-eh, maksudku lumayan lah.', 'Sesi selesai~! Hmph, kerja bagus.']),
  count: (n) => {
    if (n === 1) return male() ? 'Sesi pertama hari ini. Awal yang oke.' : 'Sesi pertama hari ini! Awal yang bagus.';
    return male() ? `Udah ${n} sesi hari ini. Jangan kegeeran.` : `Udah ${n} sesi hari ini, lumayan... bukan berarti aku bangga ya.`;
  },
  breakShort: (m) => (male() ? `Istirahat ${m} menit. Minum, gerak dikit.` : `Istirahat ${m} menit dulu ya. Minum, regangin badan!`),
  breakLong: (m, k) => (male() ? `Udah ${k} sesi beruntun. Istirahat panjang, ${m} menit. Wajib.` : `Udah ${k} sesi beruntun! Istirahat panjang ${m} menit, kamu pantes dapet.`),
  breakOver: () => (male() ? ['Istirahat habis. Balik kerja.'] : ['Istirahatnya udah~ Ayo balik fokus, aku temenin.']),
  askAgain: () => (male() ? 'Istirahat habis. Lanjut fokus lagi?' : 'Istirahatnya selesai~ Lanjut fokus lagi?'),
  stopped: () => (male() ? ['Oke, berhenti dulu.', 'Udahan? Ya udah.'] : ['Oke, udahan dulu fokusnya. Istirahat yang bener ya!', 'Hmph, udahan? Ya udah, kerja bagus kok.']),
  breakSkipped: () => (male() ? ['Oke, istirahat selesai.'] : ['Oke, istirahatnya udahan.']),
  nudge: (app) => (male()
    ? [`${app}? Serius? Balik kerja.`, `Hmph. ${app} bisa nunggu. Fokus.`]
    : [`E-eh, ${app}?! Kita kan lagi fokus...`, `${app} nanti aja! Ayo fokus dulu, b-bukan aku peduli ya.`, `Ketauan buka ${app}~ Balik kerja, baka!`]),
  held: (list) => {
    const who = list.map(([n, c]) => (c > 1 ? `${n} (${c})` : n)).join(', ');
    return male() ? `Pas kamu fokus ada WA dari ${who}. Aku kasih tau satu-satu.` : `Pas kamu fokus ada WA dari ${who}. Aku bacain satu-satu ya.`;
  },
};
const one = (x) => (Array.isArray(x) ? pick(x) : x);

// ---------- state ----------
function minutesLeft() { return Math.max(0, Math.ceil((st.endsAt - Date.now()) / MIN_MS)); }
function publicState() {
  return { phase: st.phase, startedAt: st.startedAt, endsAt: st.endsAt, minutes: st.minutes, long: st.long,
    cycle: st.cycle, today: today(), minMs: MIN_MS };
}
function changed() { ctx.emit('focus-state', publicState()); ctx.changed?.(); }
function say(text, emotion = 'neutral', extra = {}) { ctx.emit('focus-say', { text, emotion, ...extra }); }

function setPhase(phase, minutes) {
  clearTimeout(phaseTimer);
  const t = Date.now();
  st.phase = phase; st.minutes = minutes || 0;
  st.startedAt = phase === 'off' ? 0 : t;
  st.endsAt = phase === 'off' ? 0 : t + minutes * MIN_MS;
  if (phase === 'focus') phaseTimer = setTimeout(focusDone, minutes * MIN_MS);
  if (phase === 'break') phaseTimer = setTimeout(breakDone, minutes * MIN_MS);
  if (phase === 'off') st.lastEnd = t;
  phase === 'focus' ? startNudges() : stopNudges();
  changed();
}

// silent: the request came through chat, so her chat reply announces it instead.
function start(minutes, silent = false) {
  if (st.phase === 'focus') return `Already focusing, ${minutesLeft()} min left.`;
  const c = cfg();
  const m = Number(minutes) > 0 ? Math.min(180, Number(minutes)) : c.minutes;
  if (st.phase === 'off' && Date.now() - st.lastEnd > 60 * 60000) st.cycle = 0; // a new run after an hour away
  setPhase('focus', m);
  if (!silent) say(one(L.start(Math.round(m * 10) / 10)), 'happy');
  return `Focus mode on for ${m} minutes. She stays quiet and holds WhatsApp until the break.`;
}

function stop(silent = false) {
  if (st.phase === 'off') return 'Focus mode was not on.';
  const wasFocus = st.phase === 'focus';
  st.cycle = 0;
  setPhase('off');
  if (!silent) say(one(wasFocus ? L.stopped() : L.breakSkipped()), 'neutral');
  if (wasFocus) setTimeout(release, silent ? 8000 : 4000);
  return wasFocus ? 'Focus mode stopped early (not counted).' : 'Break ended, focus mode off.';
}

function status() {
  const n = today();
  if (st.phase === 'off') return `Not focusing. ${n} session(s) completed today.`;
  return `${st.phase === 'focus' ? 'Focusing' : 'On a break'}, ${minutesLeft()} min left. ${n} session(s) completed today.`;
}

function focusDone() {
  const c = cfg();
  const n = addToday();
  st.cycle += 1;
  const long = st.cycle % Math.max(1, c.longEvery) === 0;
  const m = long ? c.longBreak : c.shortBreak;
  st.long = long;
  setPhase('break', m);
  say(`${one(L.done())} ${L.count(n)} ${long ? L.breakLong(m, st.cycle) : L.breakShort(m)}`, 'happy', { cheer: true });
  setTimeout(release, Math.min(9000, m * MIN_MS * 0.3)); // after she's done cheering, well before the break ends
}

async function breakDone() {
  const c = cfg();
  st.long = false;
  setPhase('off');
  if (held.length) { release(); await new Promise((r) => setTimeout(r, 12000)); } // let her finish the WA summary first
  if (c.autoStart) { say(one(L.breakOver()), 'happy', { cheer: true }); setTimeout(() => { if (st.phase === 'off') start(); }, 3500); return; }
  const yes = await ctx.confirm(L.askAgain(), 120000);
  if (yes && st.phase === 'off') start();
}

// ---------- WhatsApp held while focusing ----------
function shouldHold(name) {
  if (st.phase !== 'focus') return false;
  const n = String(name || '').toLowerCase();
  return !cfg().letThrough.some((x) => x && n.includes(String(x).toLowerCase()));
}
function hold(msg) { held.push(msg); console.log('[focus] held WA from', msg.name); }
function release() {
  if (!held.length || st.phase === 'focus') return;
  const msgs = held; held = [];
  const counts = new Map();
  for (const m of msgs) {
    const n = m.isGroup ? `${m.name} (${m.groupName})` : m.name;
    counts.set(n, (counts.get(n) || 0) + 1);
  }
  say(L.held([...counts]), 'neutral');
  setTimeout(() => ctx.releaseHeld(msgs), 5000);
}

// ---------- distraction nudges ----------
function startNudges() {
  stopNudges();
  if (!cfg().nudges) return;
  nudgeTimer = setInterval(checkDistraction, NUDGE_EVERY_MS);
}
function stopNudges() { clearInterval(nudgeTimer); nudgeTimer = null; }
async function checkDistraction() {
  if (st.phase !== 'focus' || Date.now() - lastNudge < NUDGE_COOLDOWN_MS) return;
  const f = await ctx.foreground().catch(() => null);
  if (!f?.ok) return;
  const proc = String(f.proc || '').toLowerCase(), title = String(f.title || '').toLowerCase();
  const hit = cfg().distractions.map((d) => String(d).toLowerCase().trim()).filter(Boolean)
    .find((d) => proc === d || proc.includes(d.replace(/\s+/g, '')) || title.includes(d));
  if (!hit) return;
  lastNudge = Date.now();
  console.log('[focus] distraction:', hit, '(', f.proc, ')');
  say(one(L.nudge(hit[0].toUpperCase() + hit.slice(1))), 'annoyed');
}

// ---------- tray ----------
function trayItem() {
  const n = today(), c = cfg();
  const head = st.phase === 'focus' ? `Focusing · ${minutesLeft()} min left`
    : st.phase === 'break' ? `${st.long ? 'Long break' : 'Break'} · ${minutesLeft()} min left` : `Today: ${n} session${n === 1 ? '' : 's'}`;
  const items = [{ label: head, enabled: false }, { type: 'separator' }];
  if (st.phase === 'focus') items.push({ label: 'Stop focus', click: () => stop() });
  else {
    items.push({ label: `Start focus (${c.minutes} min)`, click: () => start() });
    if (c.minutes !== 50) items.push({ label: 'Start focus (50 min)', click: () => start(50) });
    if (st.phase === 'break') items.push({ label: 'End break', click: () => stop() });
  }
  return { label: st.phase === 'off' ? 'Focus' : `Focus (${st.phase === 'focus' ? 'on' : 'break'})`, submenu: items };
}

function tooltip() {
  if (st.phase === 'off') return '';
  return st.phase === 'focus' ? ` · focusing, ${minutesLeft()} min left` : ` · break, ${minutesLeft()} min left`;
}

function init(c) { ctx = c; }
const isFocusing = () => st.phase === 'focus';

module.exports = { init, start, stop, status, shouldHold, hold, isFocusing, publicState, trayItem, tooltip, DEFAULTS };
