// Habits — local, opt-in learning of when and how the user uses the PC (config.learning, off by default).
// Every ~30 s it looks at the foreground window and appends ONE line to data/habits/<day>.jsonl:
//   {"t":"14:03:30","p":"code","c":"work"}   (clock time, process name, coarse category)
// Window titles are read only to honor the ignore list and to tell YouTube from other browsing;
// they are never written anywhere. Windows matching learning.ignoreWindowsMatching are not recorded
// at all. Files older than 30 days are deleted. From the files it builds a small profile (usual
// start/stop, main apps per time of day, long sessions) used for gentle, rate-limited nudges and
// for the "kamu tau kebiasaan aku apa?" summary. No electron imports: main.js passes everything in.
const fs = require('fs');
const path = require('path');

const SAMPLE_MS = 30000;
const KEEP_DAYS = 30;
const DAY_START_H = 4;            // a "day" runs 04:00 → 04:00, so 1 am still counts as the night before
const RUN_GAP_MS = 10 * 60000;    // a session survives short switches away of up to 10 min
const IDLE_SEC = 5 * 60;          // no input for 5 min = away, nothing recorded
const LONG_SESSION_MIN = 90;      // what the profile calls a long session

// ---------- categories ----------
const CATS = {
  games: /^(robloxplayerbeta|valorant(-win64-shipping)?|league of legends|leagueclient|genshinimpact|zenlesszonezero|starrail|cs2|csgo|dota2|fortniteclient-win64-shipping|minecraft(launcher)?|javaw|gta5|rdr2|eldenring|overwatch|r5apex|pubg|tslgame|rocketleague|osu!|wuthering waves|client-win64-shipping|steam|epicgameslauncher|riotclientservices|battle\.net|mobilelegends|ldplayer|bluestacks|hd-player)$/i,
  chat: /^(discord|whatsapp|whatsapp\.root|telegram|line|signal|messenger|zalo|skype)$/i,
  media: /^(spotify|vlc|wmplayer|music\.ui|potplayermini64|potplayer|mpc-hc64|mpc-hc|netflix|primevideo|applemusic|itunes|video\.ui|obs64)$/i,
  work: /^(code|code - insiders|cursor|devenv|idea64|pycharm64|webstorm64|rider64|clion64|android studio|studio64|sublime_text|notepad\+\+|notepad|winword|excel|powerpnt|onenote|outlook|olk|notion|obsidian|figma|photoshop|illustrator|afterfx|premiere pro|adobe premiere pro|blender|unity|unreal(editor)?|godot.*|windowsterminal|wt|powershell|pwsh|cmd|postman|docker desktop|slack|teams|ms-teams|zoom|acrobat|acrord32|robloxstudiobeta|claude)$/i,
};
const BROWSERS = /^(chrome|msedge|firefox|brave|opera|vivaldi|arc|zen)$/i;
const TITLE_MEDIA = /youtube|netflix|twitch|disney\+|prime video|spotify|anime|vidio|bilibili|tiktok/i;
const TITLE_CHAT = /whatsapp|discord|telegram|messenger|instagram/i;
const TITLE_WORK = /github|gitlab|stack overflow|google docs|google sheets|jira|confluence|notion|figma|vercel|localhost|claude|chatgpt/i;
const TITLE_GAMES = /roblox|itch\.io|poki|chess\.com/i;

function categorize(proc, title = '') {
  const p = String(proc || '').toLowerCase();
  if (BROWSERS.test(p)) {
    if (TITLE_MEDIA.test(title)) return 'media';
    if (TITLE_CHAT.test(title)) return 'chat';
    if (TITLE_GAMES.test(title)) return 'games';
    if (TITLE_WORK.test(title)) return 'work';
    return 'browsing';
  }
  for (const [cat, re] of Object.entries(CATS)) if (re.test(p)) return cat;
  return 'other';
}

// Matches the process name or the window title against the user's ignore list (plain words, any case).
function isIgnored(proc, title, list) {
  const hay = `${proc || ''}\n${title || ''}`.toLowerCase();
  return (list || []).some((w) => w && hay.includes(String(w).toLowerCase()));
}

// ---------- time helpers ----------
const pad = (n) => String(n).padStart(2, '0');
function dayKey(d) { // habit day of a Date, as YYYY-MM-DD
  const x = new Date(d.getTime() - DAY_START_H * 3600000);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
// "13:05:00" → minutes since the day started at 04:00 (0..1439)
function dayMin(t) {
  const [h, m] = t.split(':').map(Number);
  return (h * 60 + m - DAY_START_H * 60 + 1440) % 1440;
}
const fmtMin = (m) => { const a = (Math.round(m) + DAY_START_H * 60) % 1440; return `${pad(Math.floor(a / 60))}:${pad(a % 60)}`; };
const fmtDur = (min) => { const m = Math.round(min); return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${m}m`; };
const durId = (min) => { const m = Math.round(min); return m >= 60 ? `${Math.floor(m / 60)} jam${m % 60 ? ` ${m % 60} menit` : ''}` : `${m} menit`; };
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
// Time-of-day buckets by clock hour.
function period(t) {
  const h = Number(t.slice(0, 2));
  return h >= 4 && h < 12 ? 'morning' : h < 18 && h >= 12 ? 'afternoon' : h >= 18 ? 'evening' : 'lateNight';
}
const NICE = { code: 'VS Code', 'code - insiders': 'VS Code', winword: 'Word', excel: 'Excel', powerpnt: 'PowerPoint',
  msedge: 'Edge', chrome: 'Chrome', firefox: 'Firefox', windowsterminal: 'Terminal', wt: 'Terminal', devenv: 'Visual Studio',
  robloxplayerbeta: 'Roblox', robloxstudiobeta: 'Roblox Studio', 'ms-teams': 'Teams', olk: 'Outlook', idea64: 'IntelliJ' };
const nice = (p) => NICE[p] || (p ? p[0].toUpperCase() + p.slice(1) : p);

// ---------- storage ----------
let dir = null;
function setDir(d) { dir = d; }
const fileFor = (key) => path.join(dir, `${key}.jsonl`);

function append(now, proc, cat) {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(fileFor(dayKey(now)), `${JSON.stringify({ t: clock(now), p: proc, c: cat })}\n`);
}
function readDay(key) {
  try {
    return fs.readFileSync(fileFor(key), 'utf8').split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch { return null; }
    }).filter((s) => s && s.t && s.p);
  } catch { return []; }
}
function listDays() {
  try { return fs.readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.jsonl$/.test(f)).map((f) => f.slice(0, 10)).sort(); } catch { return []; }
}
function prune(now = new Date()) {
  const cutoff = dayKey(new Date(now.getTime() - KEEP_DAYS * 86400000));
  for (const k of listDays()) if (k < cutoff) { try { fs.unlinkSync(fileFor(k)); } catch {} }
}
function deleteAll() {
  if (!dir || !fs.existsSync(dir)) return 0;
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    if (/\.(jsonl|json)$/.test(f)) { fs.unlinkSync(path.join(dir, f)); n++; }
  }
  resetLive();
  return n;
}

// ---------- profile ----------
// Runs of one category in a day's samples, allowing switches away of up to RUN_GAP_MS.
function sessions(samples) {
  const out = [], open = {};
  for (const s of samples) {
    const m = dayMin(s.t);
    const r = open[s.c];
    if (r && m - r.end <= RUN_GAP_MS / 60000) r.end = m;
    else { if (r) out.push(r); open[s.c] = { cat: s.c, start: m, end: m }; }
  }
  out.push(...Object.values(open));
  return out.map((r) => ({ ...r, min: r.end - r.start + SAMPLE_MS / 60000 }));
}

function buildProfile(now = new Date()) {
  const today = dayKey(now);
  const keys = listDays().filter((k) => k < today).slice(-KEEP_DAYS);
  const days = keys.map((k) => ({ key: k, samples: readDay(k) })).filter((d) => d.samples.length >= 20); // 10+ min
  const perMin = SAMPLE_MS / 60000;
  const starts = [], stops = [], byPeriod = {}, total = {}, long = [];
  const mornings = [];
  for (const d of days) {
    const mins = d.samples.map((s) => dayMin(s.t));
    starts.push(Math.min(...mins)); stops.push(Math.max(...mins));
    for (const s of d.samples) {
      const p = period(s.t);
      byPeriod[p] = byPeriod[p] || {};
      byPeriod[p][s.p] = (byPeriod[p][s.p] || 0) + perMin;
      total[s.p] = (total[s.p] || 0) + perMin;
    }
    long.push(...sessions(d.samples).filter((r) => r.min >= LONG_SESSION_MIN).map((r) => ({ ...r, day: d.key })));
    // Work apps opened in the first two hours of a weekday
    const wd = new Date(`${d.key}T12:00:00`).getDay();
    if (wd >= 1 && wd <= 5) {
      const first = Math.min(...mins);
      mornings.push(new Set(d.samples.filter((s) => s.c === 'work' && dayMin(s.t) - first <= 120).map((s) => s.p)));
    }
  }
  const top = (o, n = 3) => Object.entries(o || {}).sort((a, b) => b[1] - a[1]).slice(0, n).map(([p, m]) => ({ proc: p, min: Math.round(m) }));
  // The work app opened on most weekday mornings (at least half of them, at least 3)
  let morningApp = null;
  if (mornings.length >= 3) {
    const count = {};
    for (const s of mornings) for (const p of s) count[p] = (count[p] || 0) + 1;
    const [p, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0] || [];
    if (p && n >= Math.max(3, mornings.length / 2)) morningApp = p;
  }
  return {
    days: days.length,
    since: days[0]?.key || null,
    usualStart: median(starts),
    usualStop: median(stops),
    periods: Object.fromEntries(['morning', 'afternoon', 'evening', 'lateNight'].map((p) => [p, top(byPeriod[p])])),
    topApps: top(total, 5),
    longSessions: { count: long.length, longest: long.sort((a, b) => b.min - a.min)[0] || null,
      byCat: long.reduce((o, r) => ((o[r.cat] = (o[r.cat] || 0) + 1), o), {}) },
    morningApp,
  };
}

// Plain-English summary for the AI to retell in character.
function summary(now = new Date()) {
  if (!cfg().enabled) return 'Learning is turned off, so nothing about the user\'s habits is recorded. They can turn it on in Settings → Learning.';
  const pr = buildProfile(now);
  const todayN = readDay(dayKey(now)).length;
  if (pr.days < 2) return `Still learning: only ${pr.days} full day(s) recorded so far (plus ${fmtDur(todayN * SAMPLE_MS / 60000)} today). Need a few more days.`;
  const apps = (l) => l.map((a) => `${nice(a.proc)} (${fmtDur(a.min / pr.days)}/day)`).join(', ') || 'nothing much';
  const lines = [
    `Based on ${pr.days} days since ${pr.since}.`,
    `Usually starts around ${fmtMin(pr.usualStart)} and stops around ${fmtMin(pr.usualStop)}.`,
    `Mornings: ${apps(pr.periods.morning)}. Afternoons: ${apps(pr.periods.afternoon)}. Evenings: ${apps(pr.periods.evening)}.`,
  ];
  if (pr.periods.lateNight.length) lines.push(`After midnight: ${apps(pr.periods.lateNight)}.`);
  const L = pr.longSessions;
  if (L.count) {
    const cats = Object.entries(L.byCat).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${n} ${c}`).join(', ');
    lines.push(`${L.count} long sessions of ${LONG_SESSION_MIN}+ min without a real break (${cats}); longest ${fmtDur(L.longest.min)} of ${L.longest.cat} on ${L.longest.day}.`);
  }
  if (pr.morningApp) lines.push(`On weekday mornings they usually open ${nice(pr.morningApp)} first.`);
  return lines.join(' ');
}

// ---------- live sampling and nudges ----------
let deps = null, timer = null, live = null, nudgeState = null;
const cfg = () => ({ enabled: false, nudges: true, trackActiveApps: true, ignoreWindowsMatching: [], ...(deps?.getConfig?.() || {}) });
function resetLive() { live = { lastSeen: {}, runStart: {}, day: null, seenToday: new Set(), activeSince: null, lastActive: 0 }; }
resetLive();

const STATE_FILE = () => path.join(dir, 'nudges.json');
function loadNudgeState() {
  try { nudgeState = JSON.parse(fs.readFileSync(STATE_FILE(), 'utf8')); } catch { nudgeState = {}; }
  nudgeState.last = nudgeState.last || {};
}
function saveNudgeState() { try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(STATE_FILE(), JSON.stringify(nudgeState)); } catch {} }

// Lines per character: {f: Hana, m: Ren}. {d} = duration, {a} = app.
const LINES = {
  games: {
    f: ['Kamu udah main {d} nonstop lho. Istirahat dulu sana, minum air! B-bukan karena aku khawatir ya.',
      'Hmph, {d} main game terus. Mata kamu butuh istirahat, baka. Lima menit aja.'],
    m: ['{d} main terus. Tch. Berdiri, minum, lima menit. Abis itu terserah.',
      'Udah {d}. Istirahat bentar. Bukan nyuruh, cuma... ya udah, nyuruh.'],
  },
  lateNight: {
    f: ['Udah jam {a} lho! Kok belum tidur? ...Aku nggak nungguin kamu tidur kok, cuma ngantuk aja.',
      'Jam {a}, baka. Besok kamu nyesel. Tidur sana!'],
    m: ['Jam {a}. Masih melek? Tidur. Aku nggak mau denger kamu ngeluh besok.',
      'Tch, jam {a}. Kamu pikir kamu nggak butuh tidur?'],
  },
  stretch: {
    f: ['Kamu udah {d} di depan layar tanpa istirahat. Peregangan dulu! A-aku cuma ngingetin.',
      '{d} nonstop... punggung kamu gimana tuh? Berdiri bentar dong.'],
    m: ['{d} nggak gerak. Berdiri, regangin badan. Cepet.',
      'Udah {d}. Istirahat dua menit, nanti lanjut lagi.'],
  },
  morningApp: {
    f: ['Biasanya jam segini kamu udah buka {a}. Mau aku bukain?'],
    m: ['Biasanya kamu udah buka {a} jam segini. Mau aku buka?'],
  },
};
const GLOBAL_GAP_MS = 45 * 60000;
const MAX_PER_DAY = 4;
const COOLDOWN_MS = { games: 75 * 60000, lateNight: 90 * 60000, stretch: 2 * 3600000, morningApp: 20 * 3600000 };

function canNudge(kind, now) {
  const c = cfg();
  if (!c.enabled || c.nudges === false) return false;
  const t = now.getTime(), today = dayKey(now);
  if (nudgeState.day !== today) { nudgeState.day = today; nudgeState.count = 0; }
  if (nudgeState.count >= MAX_PER_DAY) return false;
  if (t - (nudgeState.any || 0) < GLOBAL_GAP_MS) return false;
  if (t - (nudgeState.last[kind] || 0) < COOLDOWN_MS[kind]) return false;
  return true;
}
function markNudged(kind, now) {
  nudgeState.last[kind] = nudgeState.any = now.getTime();
  nudgeState.count = (nudgeState.count || 0) + 1;
  saveNudgeState();
}
function line(kind, vars) {
  const who = deps?.character?.() === 'male' ? 'm' : 'f';
  const l = LINES[kind][who];
  return l[Math.floor(Math.random() * l.length)].replace('{d}', vars.d || '').replace('{a}', vars.a || '');
}

// Decides which nudge (if any) fits right now. Returns { kind, text, offerApp? } or null.
function checkNudges(now, profile) {
  const t = now.getTime();
  const run = (c) => (live.lastSeen[c] && t - live.lastSeen[c] < 2 * SAMPLE_MS ? (t - live.runStart[c]) / 60000 : 0);
  const gameMin = run('games');
  if (gameMin >= 180 && canNudge('games', now)) return { kind: 'games', text: line('games', { d: durId(Math.floor(gameMin / 30) * 30) }) };
  // Late night: past 00:30 (or 30 min past their usual stop if that's earlier), until 04:00.
  const h = now.getHours(), m = h * 60 + now.getMinutes();
  if (h < DAY_START_H) {
    const usual = profile?.usualStop != null ? (profile.usualStop + DAY_START_H * 60) % 1440 : null;
    const after = usual != null && usual < DAY_START_H * 60 ? Math.max(30, usual + 30) : 30;
    if (m >= after && canNudge('lateNight', now)) return { kind: 'lateNight', text: line('lateNight', { a: `${h}:${pad(now.getMinutes())}` }) };
  }
  const activeMin = live.activeSince ? (t - live.activeSince) / 60000 : 0;
  if (activeMin >= 120 && gameMin < 60 && canNudge('stretch', now)) return { kind: 'stretch', text: line('stretch', { d: durId(Math.floor(activeMin / 30) * 30) }) };
  // Morning: their usual work app isn't open yet, 20–150 min after they usually start, weekdays.
  const wd = now.getDay();
  if (profile?.morningApp && wd >= 1 && wd <= 5 && profile.usualStart != null && !live.seenToday.has(profile.morningApp)) {
    const sinceStart = (m - DAY_START_H * 60 + 1440) % 1440 - profile.usualStart;
    if (sinceStart >= 20 && sinceStart <= 150 && activeMin >= 15 && canNudge('morningApp', now)) {
      return { kind: 'morningApp', text: line('morningApp', { a: nice(profile.morningApp) }), offerApp: profile.morningApp };
    }
  }
  return null;
}

let profileCache = null;
function profile(now) {
  const k = dayKey(now);
  if (!profileCache || profileCache.key !== k) profileCache = { key: k, p: buildProfile(now) };
  return profileCache.p;
}

// One sample. Exported so tests can drive it with a fake clock and a fake foreground window.
async function tick(now = deps.now ? deps.now() : new Date()) {
  const c = cfg();
  if (!c.enabled || c.trackActiveApps === false) return { recorded: false, reason: 'off' };
  if ((await deps.idleSeconds?.()) >= IDLE_SEC) { live.activeSince = null; return { recorded: false, reason: 'idle' }; }
  const f = await deps.foreground();
  if (!f?.ok || !f.proc || /^(electron|desk-pet|lockapp|searchhost|shellexperiencehost)$/i.test(f.proc)) return { recorded: false, reason: 'none' };
  if (isIgnored(f.proc, f.title, c.ignoreWindowsMatching)) return { recorded: false, reason: 'ignored' };
  const proc = String(f.proc).toLowerCase().replace(/\.exe$/, '').slice(0, 60);
  const cat = categorize(proc, f.title);
  append(now, proc, cat);
  const t = now.getTime(), key = dayKey(now);
  if (live.day !== key) { live.day = key; live.seenToday = new Set(readDay(key).map((s) => s.p)); prune(now); }
  live.seenToday.add(proc);
  if (!live.lastSeen[cat] || t - live.lastSeen[cat] > RUN_GAP_MS) live.runStart[cat] = t;
  live.lastSeen[cat] = t;
  if (!live.activeSince || t - live.lastActive > RUN_GAP_MS) live.activeSince = t;
  live.lastActive = t;

  const n = checkNudges(now, profile(now));
  if (n) {
    markNudged(n.kind, now);
    if (n.offerApp && deps.confirm) {
      deps.confirm(n.text, 60000).then((yes) => yes && deps.openApp?.(n.offerApp)).catch(() => {});
    } else deps.say?.(n.text);
  }
  return { recorded: true, proc, cat, nudge: n };
}

// deps: { dir, getConfig(), foreground(), idleSeconds(), say(text), confirm(text, ms), openApp(proc), character(), now() }
function start(d) {
  deps = d; setDir(d.dir); loadNudgeState(); resetLive(); profileCache = null;
  if (cfg().enabled) prune();
  clearInterval(timer);
  timer = setInterval(() => tick().catch((e) => console.error('[habits]', e.message)), SAMPLE_MS);
}
function stop() { clearInterval(timer); timer = null; }

module.exports = {
  start, stop, tick, summary, buildProfile, deleteAll, prune, categorize, isIgnored, dayKey,
  folder: () => dir, enabled: () => cfg().enabled,
  _test: { setDir, resetLive, loadNudgeState, checkNudges, sessions, live: () => live },
};
