// Her on the user's Discord profile (Rich Presence): what she's doing right now, silly lines and counts that
// change by themselves, with a small moving picture of her. Goes through the Discord app on this PC (its local
// pipe), the way games do it: no account login, nothing automated on the account. Off until switched on.
//
// Everybody can see it, so only presence-lines.js, lines the AI wrote without knowing anything about the user
// (presence-daily.js), counts and what the user asked to show go out. What the user is doing is at most a kind
// ("coding", "in a meeting"), never an app name, a title, a contact or a message.
const { ipcMain, powerMonitor } = require('electron');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { LINES, REMARKS, MOMENTS, MOODS } = require('./presence-lines');
const daily = require('./presence-daily');
const { USER_DIR, config, active, saveConfigKey, toSettings, SELFTEST } = require('./context');
const focus = require('../focus');

const DEFAULTS = { enabled: false, about: true, daily: true, button: false, text: '', until: 0 };
const HOME = 'https://github.com/SyuQyu/desk-pet'; // where the "Meet Hana" button goes
const PICS = 'https://raw.githubusercontent.com/SyuQyu/desk-pet/main/docs/presence/';
const TYPE = { play: 0, listen: 2, watch: 3, compete: 5 };
const MIN_GAP = 15000;             // Discord takes 5 changes in 20 s; this stays far under it
const EVERY = [40000, 80000];      // a new line this often while nothing changes
const AWAY_S = 10 * 60;
const HOLD = 35000;                // a line about something that just happened stays at least this long
const FILE = path.join(USER_DIR, 'data', 'presence.json'), DAILY = path.join(USER_DIR, 'data', 'presence-daily.json');
const cfg = () => ({ ...DEFAULTS, ...(config.presence || {}) });
const save = (patch) => { config.presence = { ...cfg(), ...patch }; saveConfigKey('presence', config.presence); };

// ---------- what she's doing (src/pet/presence.js tells), today's counts and those since the first day ----------
let pet = { mode: 'idle' }, scene = 'idle', sceneSince = Date.now();
const day = () => new Date().toLocaleDateString('en-CA');
const ZERO = { pokes: 0, dances: 0, naps: 0, shows: 0, carries: 0, mins: 0 };
let counts = null;
function today() {
  if (!counts) try { counts = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  if (counts?.day !== day()) counts = { day: day(), ...ZERO, all: counts?.all };
  // The first day is the day her data folder was made.
  if (!counts.all) { let since = day(); try { since = new Date(fs.statSync(path.dirname(FILE)).birthtimeMs).toLocaleDateString('en-CA'); } catch {} const { day: _d, all: _a, ...now } = counts; counts.all = { ...ZERO, ...now, since, best: now.pokes, record: '', level: levelOf(now) }; }
  return counts;
}
/** Slow on purpose: about level 3 after the first full day, 14 after a month. */
function levelOf(a) { return 1 + Math.floor(Math.sqrt((5 * (a.mins / 60) + a.pokes + 3 * a.dances + 2 * a.naps + 2 * a.shows + a.carries) / 12)); }
/** Everything a line can name: today's counts and those since the first day. */
function facts(c = today()) {
  const a = c.all, date = (s) => new Date(`${s}T12:00`);
  return { ...c, hours: Math.floor(c.mins / 60), days: Math.round((date(c.day) - date(a.since)) / 86400000) + 1, level: a.level, best: a.best, allpokes: a.pokes, alldances: a.dances, allhours: Math.floor(a.mins / 60) };
}
let writeTimer = null;
function count(k, n = 1) {
  if (SELFTEST) return; // taking pictures isn't her day
  const c = today(), a = c.all;
  c[k] = (c[k] || 0) + n; a[k] = (a[k] || 0) + n;
  if (k === 'pokes' && c.pokes > a.best) { if (a.best >= 5 && a.record !== c.day) { a.record = c.day; moment('record'); } a.best = c.pokes; }
  if (levelOf(a) > a.level) { a.level = levelOf(a); moment('level'); }
  writeTimer ||= setTimeout(() => { writeTimer = null; try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(counts)); } catch {} }, 5000);
}
const DOING = ['tv', 'laptop', 'phone', 'pc', 'read', 'coffee', 'snack', 'guitar', 'music'];
function sceneOf(p, phase = 'off', idle = 0) {
  if (p.carried) return 'carried';
  if (p.hanging) return 'hanging';
  if (phase === 'focus') return 'focus';
  if (p.busy) return 'think';
  if (p.talk) return 'talk';
  if (DOING.includes(p.activity)) return p.activity;
  if (p.mode === 'sleep') return 'sleep';
  if (p.activity === 'bed') return 'bed';
  if (idle >= AWAY_S) return 'away';
  if (p.activity === 'peek') return 'peek';
  if (p.dance) return 'dance';
  if (['happy', 'annoyed', 'shy'].includes(p.emotion)) return p.emotion;
  if (p.perched) return 'perched';
  if (phase === 'break') return 'break';
  return p.mode === 'walk' ? 'walk' : 'idle';
}
const COUNTED = { dance: 'dances', sleep: 'naps', tv: 'shows', carried: 'carries' };
// Passing moments don't replace a line by themselves (she walks and smiles all day); these do.
const BIG = new Set([...DOING, 'sleep', 'bed', 'dance', 'focus', 'break', 'away', 'hanging', 'carried', 'peek', 'talk']);
function petState(p) {
  if (p.poke) { count('pokes'); pokedAt.push(Date.now()); pokedAt.splice(0, pokedAt.length - 5); return; }
  if (['happy', 'annoyed', 'shy'].includes(p.emotion)) felt = { mood: p.emotion, at: Date.now() };
  pet = p;
  look();
}
let phaseWas = 'off';
function look() {
  const { phase } = focus.publicState(), idle = powerMonitor.getSystemIdleTime(), next = sceneOf(pet, phase, idle);
  if (phaseWas === 'focus' && phase === 'break') moment('focus'); // done, not stopped early
  phaseWas = phase;
  if (next === scene) return;
  // Only with the user really there: she also dozes off or turns the TV on while they are away.
  if (Date.now() - sceneSince > 5 * 60000 && idle < 60) { if (scene === 'away') moment('back'); else if (scene === 'sleep') moment('woke'); }
  const was = scene;
  scene = next; sceneSince = Date.now();
  if (COUNTED[next]) count(COUNTED[next]);
  // 3 s to settle first, so a quick pick-up and drop isn't two changes.
  if (BIG.has(next) || BIG.has(was)) plan(3000);
}

// ---------- something just happened ----------
let now = null, holdUntil = 0; // now: { what, at }, not said yet
/** Said once on the next change, a few seconds from now; the newest one wins, and after 3 minutes it is old news. */
function moment(what) {
  if (!MOMENTS[what] || SELFTEST) return;
  now = { what, at: Date.now() };
  holdUntil = 0; plan(2000);
}

// ---------- her mood, the little face in the corner ----------
let felt = { mood: 'calm', at: 0 };
const pokedAt = [];
function moodOf(sc, f = felt, t = Date.now(), pokes = pokedAt, h = new Date(t).getHours()) {
  if (sc === 'sleep' || sc === 'bed') return 'sleepy';
  if (sc === 'dance') return 'dancing';
  if (sc === 'carried' || sc === 'hanging' || (pokes.length >= 5 && t - pokes[0] < 10 * 60000)) return 'annoyed';
  if (sc === 'think' || sc === 'focus') return 'busy';
  if (t - f.at < 5 * 60000) return f.mood;
  if (h >= 23 || h < 5) return 'sleepy';
  return sc === 'tv' || sc === 'break' ? 'happy' : 'calm';
}

// ---------- is the user in a meeting? ----------
// Yes while one is being recorded or the calendar has one of theirs going on. Only "in a meeting" leaves this file.
let events = [], eventsAt = 0, meetSince = 0;
async function calendar() {
  const google = require('../google');
  if ((!cfg().about && config.followUser === false) || !google.isConnected() || Date.now() - eventsAt < 10 * 60000) return;
  eventsAt = Date.now();
  try { events = (await google.events(new Date(), new Date(Date.now() + 3 * 3600000))).filter((e) => !e.allDay && e.end - e.start <= 3 * 3600000).map((e) => [+e.start, +e.end]); } catch { events = []; }
}
const inEvent = (list, t = Date.now()) => list.some(([a, b]) => t >= a && t < b);
/** For her own quietness on the desktop (around.js), also when Discord isn't told. */
async function inMeeting() { await calendar(); return !!require('./meeting').recording() || inEvent(events); }
function meeting() {
  const on = !!cfg().about && (require('./meeting').recording() || inEvent(events));
  if (on && !meetSince) meetSince = Date.now();
  if (!on && meetSince) { if (Date.now() - meetSince > 8 * 60000 && powerMonitor.getSystemIdleTime() < AWAY_S) moment('meet'); meetSince = 0; }
  return on;
}

// ---------- what the user is doing, as a kind only ----------
const KINDS = [
  ['meet', /^(zoom|ms-teams|teams|webex.*)$/i],
  ['code', /^(code|code - insiders|cursor|windsurf|devenv|rider64|idea64|webstorm64|pycharm64|phpstorm64|goland64|clion64|studio64|sublime_text|zed|windowsterminal|robloxstudiobeta|godot.*|unity)$/i],
  ['game', /^(robloxplayerbeta|valorant.*|cs2|dota2|league of legends|minecraft.*|genshinimpact|starrail|zenlesszonezero|fortniteclient.*|r5apex|gta5|eldenring|osu!?|overwatch)$/i],
  ['design', /^(blender|figma|photoshop|illustrator|afterfx|adobe premiere pro|resolve|krita|clipstudiopaint|affinity.*)$/i],
];
const kindOf = (proc) => KINDS.find(([, re]) => re.test(String(proc || '').replace(/\.exe$/i, '')))?.[0] || null;

// ---------- picking a line ----------
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const recent = [];
function fill(line, c) {
  let ok = true;
  const f = (s) => s.replace(/\{(\w+)\}/g, (_m, k) => { const n = c[k] || 0; if (n < 2) ok = false; return String(n); });
  const out = [line[0], f(line[1]), f(line[2])];
  return ok ? out : null;
}
/** The pools a line may come from now: mostly what she's doing, now and then the hour, the user's work, the counts. */
function pools(sc, kind, d = new Date()) {
  const h = d.getHours(), out = [[sc, BIG.has(sc) ? 10 : 5]];
  if (sc === 'focus' || sc === 'away') return out;
  if (!BIG.has(sc)) {
    if (sc !== 'idle') out.push(['idle', 3]);
    if (kind) out.push([kind, 6]);
    if (h < 4 || h >= 23) out.push(['late', 3]);
    else if (h >= 5 && h < 9) out.push(['morning', 2]);
    if (d.getDay() === 0 || d.getDay() === 6) out.push(['weekend', 2]);
  }
  out.push(['counts', 2]);
  return out;
}
function choose(sc, { kind = null, who = 'female', c = {}, d, extra = [] } = {}) {
  const sex = who === 'male' ? 'm' : 'f';
  const usable = pools(sc, kind, d).map(([name, w]) => ({ name, w, lines: (LINES[name] || []).filter((l) => !l[3] || l[3] === sex).map((l) => ({ l, f: fill(l, c) })).filter((x) => x.f) })).filter((p) => p.lines.length);
  // Not one of the last 14 lines; where there aren't that many, at least not the last few.
  let from = usable;
  for (const n of [14, 6, 2]) {
    const old = recent.slice(-n);
    const fresh = usable.map((p) => ({ ...p, lines: p.lines.filter((x) => !old.includes(x.l[1])) })).filter((p) => p.lines.length);
    if (fresh.length) { from = fresh; break; }
  }
  let r = Math.random() * from.reduce((a, p) => a + p.w, 0);
  const pool = from.find((p) => (r -= p.w) < 0) || from[0];
  // Half of the time one the AI wrote today, if there is one for this.
  const mine = extra.filter((x) => x.scene === pool.name && !recent.slice(-14).includes(x.l[1]));
  const got = mine.length && Math.random() < 0.5 ? { l: pick(mine).l } : pick(pool.lines);
  got.f ||= got.l;
  recent.push(got.l[1]); if (recent.length > 14) recent.shift();
  return { from: pool.name, verb: got.f[0], details: got.f[1], state: got.f[2] };
}
const PIC = { read: 'read', coffee: 'tea', snack: 'happy', guitar: 'happy', music: 'dance', laptop: 'code', phone: 'happy', pc: 'game', idle: 'idle', walk: 'walk', dance: 'dance', tv: 'tv', bed: 'sleep', sleep: 'sleep', carried: 'carried', hanging: 'carried', happy: 'happy', annoyed: 'annoyed', shy: 'shy', think: 'think', talk: 'talk', focus: 'read', break: 'tea', peek: 'shy', perched: 'wave', away: 'read', late: 'late', code: 'code', game: 'game', design: 'paint', meet: 'meet', counts: 'annoyed', weekend: 'dance', morning: 'morning' };
const MOMENT_PIC = { focus: 'happy', meet: 'tea', job: 'code', woke: 'morning', back: 'wave', level: 'dance', record: 'annoyed' };
// The light in her room follows the clock: pictures there are more than one of. The others have their own light.
const LIGHTS = { idle: { day: 'idle-day', dusk: 'idle', night: 'idle-night' }, walk: { day: 'walk', dusk: 'walk', night: 'walk-night' }, happy: { night: 'happy-night' }, wave: { night: 'wave-night' }, talk: { night: 'talk-night' }, think: { day: 'think-day' }, code: { night: 'code-night' } };
const lightAt = (h) => (h >= 6 && h < 16 ? 'day' : h >= 16 && h < 19 ? 'dusk' : 'night');
const picture = (p, h = new Date().getHours()) => LIGHTS[p]?.[lightAt(h)] || p;
const clean = (s) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/@(everyone|here)/gi, '$1').trim();
const fit = (s) => { const t = clean(s).slice(0, 120); return t.length < 2 ? `${t} ` : t; }; // Discord wants 2 to 128 characters

// The lines the AI wrote (presence-daily.js), new ones once a day.
let written = null, writeAt = 0;
async function writeLines() {
  written ||= daily.load(DAILY);
  if (!cfg().daily || written.day === day() || Date.now() < writeAt || !process.env.OPENROUTER_API_KEY) return;
  writeAt = Date.now() + 2 * 3600000; // didn't work: again in two hours
  try {
    const a = active(), usage = require('../usage');
    if (usage.overCap()) return;
    const got = await daily.write({ think: require('../brain').think, model: cfg().writer, name: a.name || 'Hana', male: config.character === 'male', old: written.lines });
    console.log('[presence]', got.length, 'new lines for today');
    if (got.length) written = daily.add(DAILY, written, day(), got);
  } catch (e) { console.error('[presence] new lines', e.message); }
}

let lastKind = null;
function activity() {
  const c = cfg(), a = active(), who = config.character === 'male' ? 'ren' : 'hana';
  const happened = now && Date.now() - now.at < 3 * 60000 ? now.what : null; now = null;
  const own = c.text && c.until > Date.now();
  const special = !own && happened && fill(pick(MOMENTS[happened]), facts());
  if (special) holdUntil = Date.now() + HOLD;
  const l = own ? { from: scene, verb: 'play', details: c.text, state: pick(REMARKS) }
    : special ? { verb: special[0], details: special[1], state: special[2] }
    : choose(scene, { kind: c.about ? lastKind : null, who: config.character, c: facts(), extra: c.daily ? written?.lines : [] });
  const pic = picture(special ? MOMENT_PIC[happened] : PIC[l.from] || 'idle'), mood = moodOf(scene), { level } = facts();
  const f = focus.publicState();
  return {
    name: a.name || 'Hana', type: TYPE[l.verb], status_display_type: 2, // the line itself shows under the user's name
    details: fit(l.details), state: fit(l.state),
    assets: { large_image: `${PICS}${who}-${pic}.gif`, large_text: `${a.name || 'Hana'}, level ${level}`, small_image: `${PICS}mood-${mood}.png`, small_text: MOODS[mood] },
    ...(c.button ? { buttons: [{ label: `Meet ${a.name || 'Hana'}`.slice(0, 32), url: HOME }] } : {}), // Discord shows it to everybody but the user
    timestamps: scene === 'focus' && f.endsAt ? { start: f.startedAt, end: f.endsAt } : { start: sceneSince },
    instance: false,
  };
}

// ---------- the Discord app's local pipe ----------
let sock = null, ready = false, stopped = true, timer = null, retry = null, minute = null, lastSent = 0, shown = null, prepared = null; // prepared: a line she already told the user about
let st = { status: 'off', error: null };
function setState(patch) {
  const was = st.status; st = { ...st, ...patch };
  if (was !== st.status) console.log('[presence]', st.status, st.error || '');
  toSettings('presence-state', getState());
}
const getState = () => ({ ...st, line: shown && `${shown.details} · ${shown.state}`, own: cfg().until > Date.now() ? cfg().text : '' });
// The bot token starts with the application's (public) id; only that part is used.
function appId() {
  if (/^\d{17,20}$/.test(cfg().appId || '')) return cfg().appId;
  const id = Buffer.from(String(process.env.DISCORD_BOT_TOKEN || '').split('.')[0], 'base64').toString();
  return /^\d{17,20}$/.test(id) ? id : null;
}
const pipe = (i) => (process.platform === 'win32' ? `\\\\?\\pipe\\discord-ipc-${i}` : path.join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || os.tmpdir(), `discord-ipc-${i}`));
function frame(op, o) {
  const b = Buffer.from(JSON.stringify(o)), h = Buffer.alloc(8);
  h.writeInt32LE(op, 0); h.writeInt32LE(b.length, 4);
  return Buffer.concat([h, b]);
}
/** Splits what came in into whole messages: { list: [{ op, data }], rest }. */
function unframe(buf) {
  const list = [];
  while (buf.length >= 8) {
    const n = buf.readInt32LE(4);
    if (n < 0 || n > 1 << 20) throw new Error('bad frame');
    if (buf.length < 8 + n) break;
    list.push({ op: buf.readInt32LE(0), data: JSON.parse(buf.subarray(8, 8 + n).toString('utf8') || '{}') });
    buf = buf.subarray(8 + n);
  }
  return { list, rest: buf };
}
function connect(i = 0) {
  clearTimeout(retry);
  const id = appId();
  if (stopped || sock) return;
  if (!id) { setState({ status: 'no-app' }); return; }
  let buf = Buffer.alloc(0), open = false;
  const s = sock = net.connect(pipe(i));
  s.on('connect', () => { open = true; s.write(frame(0, { v: 1, client_id: id })); });
  s.on('data', (d) => {
    try {
      const r = unframe(Buffer.concat([buf, d])); buf = r.rest;
      for (const m of r.list) onMessage(s, m);
    } catch (e) { setState({ error: e.message }); s.destroy(); }
  });
  s.on('error', () => {}); // 'close' follows
  s.on('close', () => {
    if (sock !== s) return;
    sock = null; ready = false; shown = null; clearTimeout(timer); timer = null;
    if (stopped) return;
    if (!open && i < 9) { connect(i + 1); return; }
    if (st.status !== 'error') setState({ status: 'waiting' }); // Discord isn't open (yet)
    retry = setTimeout(connect, 30000);
  });
}
function onMessage(s, { op, data }) {
  if (op === 3) { s.write(frame(4, data)); return; } // ping
  if (op === 2) { setState({ status: 'error', error: data.message || 'Discord refused the application' }); s.destroy(); return; }
  if (data.evt === 'READY') { ready = true; setState({ status: 'on', error: null }); plan(0); return; }
  if (data.evt === 'ERROR') { console.error('[presence]', data.data?.message); setState({ error: data.data?.message || 'error' }); return; }
  // What Discord took, once per line (it is public anyway).
  if (data.cmd === 'SET_ACTIVITY' && data.data) console.log('[presence]', `${data.data.name}: ${data.data.details} | ${data.data.state} | ${data.data.assets?.large_image || 'no picture'}`);
}
function set(a) {
  if (!ready) return;
  sock.write(frame(1, { cmd: 'SET_ACTIVITY', nonce: crypto.randomUUID(), args: { pid: process.pid, ...(a ? { activity: a } : {}) } }));
  shown = a; lastSent = Date.now();
  toSettings('presence-state', getState());
}
/** The next change in `ms`, never sooner than MIN_GAP after the last one. */
function plan(ms) {
  if (stopped || !ready) return;
  clearTimeout(timer);
  timer = setTimeout(next, Math.max(ms, lastSent + MIN_GAP - Date.now(), holdUntil - Date.now(), 0));
}
async function next() {
  if (cfg().about) lastKind = meeting() ? 'meet' : kindOf((await require('./windows').foregroundShared().catch(() => null))?.proc);
  if (stopped || !ready) return;
  set(prepared || activity()); prepared = null;
  plan(EVERY[0] + Math.random() * (EVERY[1] - EVERY[0]));
}

function start() {
  if (SELFTEST && !process.env.PET_SELFTEST_PRESENCE) return;
  if (!cfg().enabled) { stop(); return; }
  if (!stopped) { if (!sock) connect(); else plan(0); return; } // settings saved: show the change
  stopped = false;
  connect();
  const everyMinute = () => { calendar(); meeting(); writeLines(); };
  minute = setInterval(() => { count('mins'); look(); everyMinute(); }, 60000);
  setTimeout(everyMinute, 15000); // not while the app is still starting
}
function stop() {
  const s = sock;
  stopped = true; clearTimeout(timer); clearTimeout(retry); clearInterval(minute);
  if (s) { if (ready) set(null); sock = null; ready = false; shown = null; s.end(); }
  setState({ status: 'off', error: null });
}
function setEnabled(on) { save({ enabled: !!on }); start(); return getState(); }

// ---------- the discord_status tool (actions.js) ----------
function status(action, { text, hours } = {}) {
  const where = () => (st.status === 'waiting' ? ' The Discord app on the PC is not open, so it shows up once it is.' : st.status === 'no-app' ? ' It needs the bot token in Settings → Connections → Discord first.' : st.status === 'error' ? ` Discord refused it: ${st.error}.` : '');
  if (action === 'on' || action === 'off') { setEnabled(action === 'on'); return `${action === 'on' ? 'You are on their Discord profile now, with lines that change by themselves.' : 'You are off their Discord profile.'}${action === 'on' ? where() : ''}`; }
  if (action === 'set') {
    const t = clean(text).slice(0, 120);
    if (!t) return 'Failed: no text to show.';
    const h = Math.min(Math.max(Number(hours) || 6, 0.25), 72);
    save({ enabled: true, text: t, until: Date.now() + h * 3600000 }); start();
    return `Their Discord profile now says "${t}" for ${h} hour(s), with your own comment under it. After that your own lines come back.${where()}`;
  }
  if (action === 'clear') { save({ text: '', until: 0 }); start(); return 'Their own text is gone from Discord; your changing lines are back.'; }
  if (!cfg().enabled) return 'You are not on their Discord profile (it is switched off).';
  if (action === 'next') {
    if (!ready) return `Nothing changed.${where()}`;
    holdUntil = 0; prepared = activity(); plan(0);
    return `Their Discord profile now shows: "${prepared.details}", "${prepared.state}" (within a few seconds).`;
  }
  return shown ? `Their Discord profile shows: ${shown.name}, "${shown.details}", "${shown.state}".` : `Nothing is showing on Discord right now.${where()}`;
}

ipcMain.on('pet-state', (_e, p) => { if (p && typeof p === 'object') petState(p); });
ipcMain.handle('presence-state', getState);

module.exports = { kindOf, inMeeting, moment, start, stop, status, setEnabled, getState, cfg, DEFAULTS, _test: { sceneOf, choose, pools, kindOf, frame, unframe, fill, fit, PIC, MOMENT_PIC, LIGHTS, picture, moodOf, levelOf, inEvent, LINES } };
