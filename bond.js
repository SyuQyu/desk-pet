// How close the two of them are. It grows by itself, slowly, from talking: every day they talk counts a little, and
// it never goes down. With it come the things only the two of them share: running jokes and moments worth remembering,
// picked up by the same pass that keeps the memory (memory.js), so they cost nothing extra.
// In her prompt it changes how open she is, never what she may do. The user sees it, removes moments and starts over in
// Settings → Privacy & memory or by asking. Kept on the server and the PC alike (sync.js); off when memory is off.
const path = require('path');
const store = require('./store');

const STAGES = [ // points from, name, name in Indonesian, how she is
  [0, 'just getting to know each other', 'baru kenal', 'You are still a bit guarded: the tsundere coat is on, and you are curious about them.'],
  [60, 'friends', 'temen', 'You are friends: you tease freely, and you admit now and then that you like having them around.'],
  [220, 'close friends', 'temen deket', 'You are close friends: less pretending. You say it when you were waiting for them or are proud of them, and only fluster about it afterwards.'],
  [550, 'best friends', 'sahabat', 'You are best friends: warm and at ease, you finish their sentences, and the grumbling is only a game you both know.'],
  [1200, 'partners in everything', 'partner in crime', 'You know each other inside out: open, calm and loyal, with a private sort of humour. The old tsundere lines are a joke between you now.'],
];
const DAY_MAX = 15, KEEP = 40, TOMBSTONE = 90 * 86400000;
const fresh = () => ({ epoch: 0, since: 0, base: 0, days: {}, moments: [], gone: {}, told: 0 });
let dir = null, s = fresh(), on = () => true, onChange = null, timer = null;
const file = () => path.join(dir, 'data', 'bond.json');
const dayOf = (t = Date.now()) => new Date(t).toLocaleDateString('en-CA', { timeZone: 'Asia/Jakarta' });

/** facts: what she remembers already (memory.list()), so somebody she has known for weeks doesn't start as a stranger. */
function init(userDir, opts = {}) {
  if (opts.enabled) on = opts.enabled;
  if (dir === userDir) return;
  dir = userDir; clearTimeout(timer);
  const j = store.read(file());
  s = { ...fresh(), ...(j || {}) };
  if (!j && opts.facts?.length) { s.base = Math.min(100, opts.facts.length * 2); s.since = Math.min(...opts.facts.map((f) => f.created || Date.now())); s.told = stage(); }
}
function save(silent) {
  if (!dir) return;
  const cut = Date.now() - TOMBSTONE;
  for (const [id, t] of Object.entries(s.gone)) if (t < cut) delete s.gone[id];
  store.write(file(), s);
  if (!silent && onChange) { clearTimeout(timer); timer = setTimeout(() => onChange(exportState()), 1500); timer.unref?.(); }
}

const points = () => s.base + Object.values(s.days).reduce((a, d) => a + Math.min(DAY_MAX, (d.pc || 0) + (d.srv || 0)), 0);
const stage = (p = points()) => STAGES.findLastIndex(([from]) => p >= from);
/** One exchange happened on this side: 'pc' or 'srv' (each counts its own, so merging never counts twice). */
function turn(side = 'pc') {
  if (!dir || !on()) return;
  const d = (s.days[dayOf()] ||= {});
  s.since ||= Date.now();
  d[side] = (d[side] || 0) + 1;
  save();
}

const words = (t) => String(t || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
function alike(a, b) { const A = new Set(words(a)), B = new Set(words(b)); return A.size && B.size && [...A].filter((w) => B.has(w)).length / Math.min(A.size, B.size) >= 0.7; }
/** What the memory pass found: [{ text, kind: 'joke' | 'moment' }]. Returns how many are new. */
function learn(list) {
  if (!dir || !on()) return 0;
  let n = 0;
  for (const m of (Array.isArray(list) ? list : []).slice(0, 2)) {
    const text = String(m?.text || '').trim().replace(/\s+/g, ' ').slice(0, 200);
    if (words(text).length < 3 || s.moments.some((x) => alike(x.text, text))) continue;
    s.moments.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: Date.now(), kind: m.kind === 'joke' ? 'joke' : 'moment', text });
    n++;
  }
  if (n) { s.moments = s.moments.slice(-KEEP); save(); }
  return n;
}
const moments = () => s.moments.slice().reverse();
function remove(id) {
  const i = s.moments.findIndex((m) => m.id === id);
  if (i < 0) return false;
  s.gone[id] = Date.now(); s.moments.splice(i, 1); save(); return true;
}
/** Everything shared is forgotten, the closeness stays (goes along with "forget everything" in memory.js). */
function forgetMoments() { for (const m of s.moments) s.gone[m.id] = Date.now(); s.moments = []; if (dir) save(); }
/** Strangers again. The other side follows, whatever it still had. */
function reset() { s = { ...fresh(), epoch: Date.now() }; save(); }

// ---------- sync ----------
function exportState() { return s; }
function setOnChange(fn) { onChange = fn; }
function merge(o) {
  if (!dir || !o || typeof o !== 'object' || (o.epoch || 0) < s.epoch) return;
  if ((o.epoch || 0) > s.epoch) { s = { ...fresh(), ...o }; save(true); return; }
  s.base = Math.max(s.base, o.base || 0); s.told = Math.max(s.told, o.told || 0);
  s.since = Math.min(s.since || Infinity, o.since || Infinity); if (!Number.isFinite(s.since)) s.since = 0;
  for (const [d, v] of Object.entries(o.days || {})) { const mine = (s.days[d] ||= {}); for (const k of ['pc', 'srv']) if ((v?.[k] || 0) > (mine[k] || 0)) mine[k] = v[k]; }
  Object.assign(s.gone, o.gone || {});
  const all = new Map([...s.moments, ...(o.moments || [])].filter((m) => m?.id && m.text && !s.gone[m.id]).map((m) => [m.id, m]));
  s.moments = [...all.values()].sort((a, b) => a.at - b.at).slice(-KEEP);
  save(true);
}

// ---------- in her prompt ----------
const daysKnown = (t = Date.now()) => (s.since ? Math.round((new Date(dayOf(t)) - new Date(dayOf(s.since))) / 86400000) : 0);
const ROUND = new Set([7, 30, 50, 100, 200, 300, 365, 500, 730, 1000]);
function promptBlock(userText, t = Date.now()) {
  if (!dir || !on()) return '';
  const k = stage(), w = new Set(words(userText)), days = daysKnown(t);
  const near = s.moments.filter((m) => words(m.text).some((x) => x.length > 3 && w.has(x))).slice(-2);
  const rest = s.moments.filter((m) => !near.includes(m)), other = rest.length ? rest[Math.floor(t / 1200000) % rest.length] : null; // another one every 20 minutes
  const mine = [...near, ...(other ? [other] : [])];
  return [
    `How close you two are: ${STAGES[k][1]}${days > 1 ? `, ${days} days since you met` : ''}. ${STAGES[k][3]} This colours your tone only: work, facts and warnings stay exactly as clear as ever.`,
    ...(k > s.told ? [`Something new: you have just become ${STAGES[k][1]}. Let it slip once, shyly, if this is a relaxed chat.`] : []),
    ...(ROUND.has(days) ? [`Today it is ${days} days since you met. Mention it once if it fits.`] : []),
    ...(mine.length ? ['Only between you two (refer to one only when it really fits, lightly, not in every reply; never make up others):', ...mine.map((m) => `- ${m.text} (${m.kind === 'joke' ? 'running joke' : 'moment'}, ${dayOf(m.at)})`)] : []),
  ].join('\n');
}
/** A relaxed answer went out with that news in its prompt: not again. */
function said() { const k = stage(); if (dir && k > s.told) { s.told = k; save(); } }

/** For Settings and the tool. */
function view() {
  const p = points(), k = stage(p), from = STAGES[k][0], to = STAGES[k + 1]?.[0];
  return { on: on(), stage: k, stages: STAGES.length, name: STAGES[k][1], id: STAGES[k][2], next: STAGES[k + 1]?.[1] || null, part: to ? (p - from) / (to - from) : 1, days: daysKnown(), moments: moments() };
}
const tools = {
  our_bond: {
    description: 'How close you and the user are, and the inside jokes and moments you share ("kita udah sedeket apa?", "inside joke kita apa aja?"). show: look it up. save: keep something the user wants the two of you to remember ("ini jadi inside joke kita ya"). remove: drop one.',
    params: { action: { type: 'string', enum: ['show', 'save', 'remove'] }, text: { type: 'string', description: 'save: the joke or moment in one short sentence. remove: words from it' } },
    required: ['action'],
    async run({ action, text }) {
      if (!on()) return 'Memory is switched off in Settings, so nothing of this is kept.';
      if (action === 'save') return learn([{ text, kind: 'joke' }]) ? `Kept between you two: ${text}` : 'Not saved: that is already there, or too short to be worth it.';
      if (action === 'remove') { const m = s.moments.find((x) => alike(x.text, text)); return m && remove(m.id) ? `Dropped: ${m.text}` : 'Failed: nothing like that among the things you share.'; }
      const v = view();
      return `You two are ${v.name} ("${v.id}")${v.days > 1 ? `, ${v.days} days since you met` : ''}.${v.next ? ` Next: ${v.next}, about ${Math.round(v.part * 100)}% of the way; it grows by talking.` : ''}\n${v.moments.length ? v.moments.slice(0, 12).map((m) => `- ${m.text} (${dayOf(m.at)})`).join('\n') : 'No inside jokes or moments kept yet; they come by themselves.'}`;
    },
  },
};
const SOUNDS = /\bseberapa (?:deket|dekat|akrab)\b.{0,12}\bkita\b|\binside jokes?\b|\b(se)?(deket|dekat|akrab)\b.{0,12}\bapa\b.{0,12}\bkita\b|\bkita\b.{0,16}\b(sedeket|sedekat|seakrab|deket|dekat|akrab)\b|\bhow close are we\b|\b(momen|kenangan) kita\b|\bour (moments|memories)\b/i;

module.exports = { init, turn, learn, moments, remove, forgetMoments, reset, exportState, setOnChange, merge, promptBlock, said, view, tools, sounds: (t) => String(t || '').length < 200 && SOUNDS.test(t), STAGES, _test: { points, stage, set: (o) => { s = { ...fresh(), ...o }; }, off: () => { dir = null; } } };
