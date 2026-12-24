// Her on the user's Discord profile (Rich Presence): what she's doing right now, silly lines and counts that
// change by themselves, with a small moving picture of her. Goes through the Discord app on this PC (its local
// pipe), the way games do it: no account login, nothing automated on the account. Off until switched on.
//
// Everybody can see it, so only presence-lines.js, today's counts and what the user asked to show go out. What
// the user is doing is at most a kind ("coding"), never an app name, a title, a contact or a message.
const { ipcMain, powerMonitor } = require('electron');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { LINES, REMARKS } = require('./presence-lines');
const { USER_DIR, config, active, saveConfigKey, toSettings, SELFTEST } = require('./context');
const focus = require('../focus');

const DEFAULTS = { enabled: false, about: true, text: '', until: 0 };
const PICS = 'https://raw.githubusercontent.com/SyuQyu/desk-pet/main/docs/presence/';
const TYPE = { play: 0, listen: 2, watch: 3, compete: 5 };
const MIN_GAP = 15000;             // Discord takes 5 changes in 20 s; this stays far under it
const EVERY = [40000, 80000];      // a new line this often while nothing changes
const AWAY_S = 10 * 60;
const FILE = path.join(USER_DIR, 'data', 'presence.json');
const cfg = () => ({ ...DEFAULTS, ...(config.presence || {}) });
const save = (patch) => { config.presence = { ...cfg(), ...patch }; saveConfigKey('presence', config.presence); };

// ---------- what she's doing (src/pet/presence.js tells) and today's counts ----------
let pet = { mode: 'idle' }, scene = 'idle', sceneSince = Date.now();
const day = () => new Date().toLocaleDateString('en-CA');
let counts = null;
function today() {
  if (!counts) try { counts = JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch {}
  if (counts?.day !== day()) counts = { day: day(), pokes: 0, dances: 0, naps: 0, shows: 0, carries: 0, mins: 0 };
  return counts;
}
let writeTimer = null;
function count(k, n = 1) {
  if (SELFTEST) return; // taking pictures isn't her day
  const c = today(); c[k] = (c[k] || 0) + n;
  writeTimer ||= setTimeout(() => { writeTimer = null; try { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(counts)); } catch {} }, 5000);
}
function sceneOf(p, phase = 'off', idle = 0) {
  if (p.carried) return 'carried';
  if (p.hanging) return 'hanging';
  if (phase === 'focus') return 'focus';
  if (p.busy) return 'think';
  if (p.talk) return 'talk';
  if (p.activity === 'tv') return 'tv';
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
const BIG = new Set(['tv', 'sleep', 'bed', 'dance', 'focus', 'break', 'away', 'hanging', 'carried', 'peek', 'talk']);
function petState(p) {
  if (p.poke) { count('pokes'); return; }
  pet = p;
  look();
}
function look() {
  const next = sceneOf(pet, focus.publicState().phase, powerMonitor.getSystemIdleTime());
  if (next === scene) return;
  const was = scene;
  scene = next; sceneSince = Date.now();
  if (COUNTED[next]) count(COUNTED[next]);
  // 3 s to settle first, so a quick pick-up and drop isn't two changes.
  if (BIG.has(next) || BIG.has(was)) plan(3000);
}

// ---------- what the user is doing, as a kind only ----------
const KINDS = [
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
  const f = (s) => s.replace(/\{(\w+)\}/g, (_m, k) => { const n = k === 'hours' ? Math.floor((c.mins || 0) / 60) : c[k] || 0; if (n < 2) ok = false; return String(n); });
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
function choose(sc, { kind = null, who = 'female', langs = ['id'], c = {}, d } = {}) {
  const sex = who === 'male' ? 'm' : 'f';
  // Indonesian and English take turns like she does when talking, Indonesian more often.
  const lang = langs.includes('id') ? (langs.includes('en') && Math.random() < 0.3 ? 'en' : 'id') : 'en';
  const usable = pools(sc, kind, d).map(([name, w]) => ({ name, w, lines: (LINES[name]?.[lang] || []).filter((l) => !l[3] || l[3] === sex).map((l) => ({ l, f: fill(l, c) })).filter((x) => x.f) })).filter((p) => p.lines.length);
  // Not one of the last 14 lines; where there aren't that many, at least not the last few.
  let from = usable;
  for (const n of [14, 6, 2]) {
    const old = recent.slice(-n);
    const fresh = usable.map((p) => ({ ...p, lines: p.lines.filter((x) => !old.includes(x.l[1])) })).filter((p) => p.lines.length);
    if (fresh.length) { from = fresh; break; }
  }
  let r = Math.random() * from.reduce((a, p) => a + p.w, 0);
  const pool = from.find((p) => (r -= p.w) < 0) || from[0];
  const got = pick(pool.lines);
  recent.push(got.l[1]); if (recent.length > 14) recent.shift();
  return { from: pool.name, verb: got.f[0], details: got.f[1], state: got.f[2] };
}
const PIC = { idle: 'idle', walk: 'walk', dance: 'dance', tv: 'tv', bed: 'sleep', sleep: 'sleep', carried: 'carried', hanging: 'carried', happy: 'happy', annoyed: 'annoyed', shy: 'shy', think: 'think', talk: 'talk', focus: 'think', break: 'happy', peek: 'shy', perched: 'wave', away: 'wave', late: 'sleep', code: 'think', game: 'happy', design: 'think', counts: 'annoyed', weekend: 'dance', morning: 'wave' };
const clean = (s) => String(s || '').replace(/[\r\n\t]+/g, ' ').replace(/@(everyone|here)/gi, '$1').trim();
const fit = (s) => { const t = clean(s).slice(0, 120); return t.length < 2 ? `${t} ` : t; }; // Discord wants 2 to 128 characters

let lastKind = null;
function activity() {
  const c = cfg(), a = active(), langs = config.languages || ['en'];
  const own = c.text && c.until > Date.now();
  const l = own ? { from: scene, verb: 'play', details: c.text, state: pick(REMARKS[langs.includes('id') ? 'id' : 'en']) }
    : choose(scene, { kind: c.about ? lastKind : null, who: config.character, langs, c: today() });
  const pic = PIC[l.from] || 'idle';
  const f = focus.publicState();
  return {
    name: a.name || 'Hana', type: TYPE[l.verb], status_display_type: 2, // the line itself shows under the user's name
    details: fit(l.details), state: fit(l.state),
    assets: { large_image: `${PICS}${config.character === 'male' ? 'ren' : 'hana'}-${pic}.gif`, large_text: a.name || 'Hana' },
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
  timer = setTimeout(next, Math.max(ms, lastSent + MIN_GAP - Date.now(), 0));
}
async function next() {
  if (cfg().about) lastKind = kindOf((await require('./windows').foregroundShared().catch(() => null))?.proc);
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
  minute = setInterval(() => { count('mins'); look(); }, 60000);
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
    prepared = activity(); plan(0);
    return `Their Discord profile now shows: "${prepared.details}", "${prepared.state}" (within a few seconds).`;
  }
  return shown ? `Their Discord profile shows: ${shown.name}, "${shown.details}", "${shown.state}".` : `Nothing is showing on Discord right now.${where()}`;
}

ipcMain.on('pet-state', (_e, p) => { if (p && typeof p === 'object') petState(p); });
ipcMain.handle('presence-state', getState);

module.exports = { start, stop, status, setEnabled, getState, cfg, DEFAULTS, _test: { sceneOf, choose, pools, kindOf, frame, unframe, fill, fit, PIC, LINES } };
