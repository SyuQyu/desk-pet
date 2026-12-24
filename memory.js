// Long-term memory: short facts about the user (name, likes, people, projects, deadlines, routines),
// kept in data/memory.json on this computer. Shared by both characters — the facts are about the user,
// so switching Hana ↔ Ren doesn't make her forget who you are.
//
// After an exchange that sounds personal (or every few turns), the tool model is asked to pull out new,
// changed or contradicted facts as JSON; they're merged here (dedupe, update, forget) and capped.
// brain.js puts the relevant facts into the system prompt. Tools let the user say "inget ya …",
// "lupain itu", "kamu inget apa tentang aku?".
const fs = require('fs');
const store = require('./store');
const path = require('path');
const bond = require('./bond');

const CATEGORIES = ['identity', 'preference', 'people', 'project', 'deadline', 'routine', 'health', 'other'];
const EVERY_N_TURNS = 4;   // extract at least this often even if nothing sounded personal
const PROMPT_FACTS = 30;   // at most this many facts go into the system prompt
// Phrases that usually mean the user just told us something about themselves.
const PERSONAL = /\b(aku|saya|gue|gw|my|i'?m|i am|i have|i like|i love|i hate|nama|namaku|suka|gak suka|nggak suka|benci|alergi|allergic|kerja|kuliah|kantor|deadline|besok|minggu depan|tanggal|ulang tahun|birthday|pacar|istri|suami|mama|papa|ibu|ayah|adik|kakak|teman|temen|project|proyek|tiap|setiap|biasanya|always|usually|every)\b/i;

let file, cfg, call, facts = [], turns = [], sinceExtract = 0, busy = false;
// Sync (PC <-> server, main/relay-client.js): ids of forgotten facts -> when, so a forget isn't undone by the
// other side's copy; onChange is told after every local change (not after a merge, so nothing echoes back).
let removed = {}, onChange = null, changeTimer = null, merging = false;
const TOMBSTONE_DAYS = 60;

const enabled = () => cfg?.memory?.enabled !== false;
const maxFacts = () => Math.max(10, Math.min(300, Number(cfg?.memory?.maxFacts) || 80));
const words = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter((w) => w.length > 2);
const sameish = (a, b) => {
  const A = new Set(words(a)), B = new Set(words(b));
  if (!A.size || !B.size) return false;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size) >= 0.8;
};
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

// { dir: USER_DIR, cfg: active config, call(messages) -> Promise<string> }
function init(opts) {
  cfg = opts.cfg; call = opts.call;
  file = path.join(opts.dir, 'data', 'memory.json');
  const j = store.read(file) || {}; facts = j.facts || []; removed = j.removed || {};
  turns = []; sinceExtract = 0;
}

function save() {
  const cut = Date.now() - TOMBSTONE_DAYS * 86400000;
  for (const [id, t] of Object.entries(removed)) if (t < cut) delete removed[id];
  store.write(file, { version: 1, facts, removed });
  if (!merging && onChange) { clearTimeout(changeTimer); changeTimer = setTimeout(() => onChange(exportState()), 1500); }
}

// ---------- sync ----------
function exportState() { return { facts, removed }; }
function setOnChange(fn) { onChange = fn; }
// Merge the other side's facts and forgets: newest edit wins, near-duplicates collapse into the newer one.
function merge(state) {
  if (!state || !Array.isArray(state.facts)) return 0;
  let n = 0;
  for (const [id, t] of Object.entries(state.removed || {})) {
    if (!(removed[id] >= t)) removed[id] = t;
    const i = facts.findIndex((f) => f.id === id && f.updated <= t);
    if (i >= 0) { facts.splice(i, 1); n++; }
  }
  for (const r of state.facts) {
    if (!r?.id || !r.text || removed[r.id] >= r.updated) continue;
    const same = facts.find((f) => f.id === r.id);
    if (same) { if (r.updated > same.updated) { Object.assign(same, r); n++; } continue; }
    const twin = facts.find((f) => sameish(f.text, r.text));
    if (twin) {
      if (r.updated > twin.updated) { removed[twin.id] = Date.now(); Object.assign(twin, r); n++; }
      else removed[r.id] = Date.now();
      continue;
    }
    facts.push({ ...r }); n++;
  }
  while (facts.length > maxFacts()) {
    const pool = facts.filter((x) => x.category !== 'identity');
    const old = (pool.length ? pool : facts).reduce((a, b) => (a.updated <= b.updated ? a : b));
    facts.splice(facts.indexOf(old), 1);
  }
  merging = true;
  try { save(); } finally { merging = false; }
  if (n) console.log('[memory] synced', n, 'change(s),', facts.length, 'facts');
  return n;
}

function list() { return facts.slice().sort((a, b) => b.updated - a.updated); }

function add(text, category = 'other', source = 'chat') {
  text = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 200);
  if (!text) return null;
  if (!CATEGORIES.includes(category)) category = 'other';
  const now = Date.now();
  const dup = facts.find((f) => sameish(f.text, text));
  if (dup) { Object.assign(dup, { text, category, updated: now }); save(); return dup; }
  const f = { id: newId(), text, category, source, created: now, updated: now };
  facts.push(f);
  // Over the cap: drop the facts that haven't been touched for the longest (identity last).
  while (facts.length > maxFacts()) {
    const pool = facts.filter((x) => x.category !== 'identity');
    const old = (pool.length ? pool : facts).reduce((a, b) => (a.updated <= b.updated ? a : b));
    facts.splice(facts.indexOf(old), 1);
  }
  save();
  return f;
}

function remove(id) {
  const i = facts.findIndex((f) => f.id === id);
  if (i < 0) return false;
  removed[id] = Date.now();
  facts.splice(i, 1); save(); return true;
}

function clear() { bond.forgetMoments(); const now = Date.now(); for (const f of facts) removed[f.id] = now; facts = []; save(); }

// Facts that match a free-text query ("udang", "alergi udang") — best matches first.
function find(query) {
  const q = words(query);
  if (!q.length) return [];
  return facts
    .map((f) => { const w = words(f.text); return { f, n: q.filter((x) => w.some((y) => y.startsWith(x) || x.startsWith(y))).length }; })
    .filter((x) => x.n > 0)
    .sort((a, b) => b.n - a.n || b.f.updated - a.f.updated)
    .map((x) => x.f);
}

// The block that goes into the system prompt: identity first, then facts matching what the user just
// said, then the most recently updated, up to PROMPT_FACTS.
function promptBlock(userText) {
  if (!enabled() || !facts.length) return '';
  const picked = new Set(facts.filter((f) => f.category === 'identity'));
  for (const f of find(userText)) picked.add(f);
  for (const f of list()) picked.add(f);
  const lines = [...picked].slice(0, PROMPT_FACTS).map((f) => `- ${f.text}`);
  return [
    'What you remember about the user (from earlier chats; use it naturally when it fits, do not recite it,',
    'and if the user corrects something, believe the user):',
    ...lines,
  ].join('\n');
}

// Called by brain.js after every exchange. Cheap: only every few turns, or right away when it sounds personal.
function observe(userText, replyText, { skip } = {}) {
  if (!enabled() || !call) return;
  turns.push({ user: String(userText).slice(0, 500), pet: String(replyText || '').slice(0, 300) });
  turns = turns.slice(-6);
  sinceExtract++;
  if (skip) return; // a memory tool already handled this turn
  if (!PERSONAL.test(userText) && sinceExtract < EVERY_N_TURNS) return;
  extract().catch((err) => console.error('[memory]', err.message));
}

async function extract() {
  if (busy) return;
  busy = true;
  const recent = turns.slice(-Math.min(turns.length, sinceExtract, 4));
  sinceExtract = 0;
  try {
    const known = facts.map((f) => `${f.id}: ${f.text}`).join('\n') || '(nothing yet)';
    const convo = recent.map((t) => `User: ${t.user}\nPet: ${t.pet}`).join('\n');
    const raw = await call([
      { role: 'system', content: [
        'You maintain a small long-term memory of facts about the USER of a desktop companion app.',
        'Read the recent conversation and decide what to change in the memory. Only lasting, useful facts the user',
        'stated about themselves: name, what they like or dislike, allergies/health, people in their life (with names',
        'and relation), jobs/studies/ongoing projects, deadlines and dates (write absolute dates when you can), routines.',
        'Ignore small talk, questions, commands to the PC, one-off moods, and anything about the pet itself.',
        'Write each fact as one short third-person sentence in English, e.g. "User is allergic to shrimp."',
        'If a known fact changed, update it by id. If the user contradicts or asks to forget a known fact, forget its id.',
        'Separately, "moments" is what the two of them share: a joke that started between them, a nickname, something fun they did together, a win they celebrated.',
        'One short English sentence, at most one, only if both would smile at it weeks from now. Nothing sad, private, or about health, money or other people. Almost always empty.',
        `Categories: ${CATEGORIES.join(', ')}. Today is ${new Date().toDateString()}.`,
        'Reply with JSON only: {"add":[{"text":"...","category":"..."}],"update":[{"id":"...","text":"..."}],"forget":["id"],"moments":[{"text":"...","kind":"joke|moment"}]}.',
        'Use empty arrays when nothing changes (that is the usual case).',
      ].join(' ') },
      { role: 'user', content: `Known facts:\n${known}\n\nRecent conversation:\n${convo}` },
    ]);
    applyChanges(parseJson(raw));
  } finally { busy = false; }
}

function parseJson(raw) {
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) return {};
  try { return JSON.parse(m[0]); } catch { return {}; }
}

function applyChanges(j) {
  let n = 0;
  for (const id of Array.isArray(j.forget) ? j.forget : []) if (remove(String(id))) n++;
  for (const u of Array.isArray(j.update) ? j.update : []) {
    const f = facts.find((x) => x.id === String(u?.id));
    if (f && u.text) { f.text = String(u.text).trim().slice(0, 200); f.updated = Date.now(); n++; }
  }
  for (const a of Array.isArray(j.add) ? j.add : []) if (a?.text && add(a.text, a.category, 'auto')) n++;
  if (enabled() && bond.learn(j.moments)) console.log('[bond] something new between them');
  if (n) { save(); console.log('[memory]', n, 'change(s),', facts.length, 'facts'); }
  return n;
}

// Tools merged into actions.js so the tool model can handle explicit requests.
const tools = {
  memory_save: {
    description: 'Remember a fact about the user for the long term (when they say "remember that…", "inget ya…", or state something important about themselves). Write it as a short third-person sentence, e.g. "User is allergic to shrimp."',
    params: { fact: { type: 'string' }, category: { type: 'string', enum: CATEGORIES } },
    async run({ fact, category }) {
      if (!enabled()) return 'Memory is switched off in Settings, so nothing was saved.';
      const f = add(fact, category || 'other', 'user');
      return f ? `Remembered: ${f.text}` : 'Nothing to remember.';
    },
  },
  memory_forget: {
    description: 'Forget facts about the user ("lupain itu", "forget that I…"). Pass words that identify the fact, or "everything" to wipe all memory.',
    params: { about: { type: 'string', description: 'Words from the fact to forget, or "everything"' } },
    confirm: ({ about }) => (/^(everything|all|semua|semuanya)$/i.test(String(about).trim()) ? 'Forget everything I know about you?' : null),
    async run({ about }) {
      if (/^(everything|all|semua|semuanya)$/i.test(String(about).trim())) { const n = facts.length; clear(); return `Forgot all ${n} facts.`; }
      const hits = find(about);
      if (!hits.length) return `I don't have anything about "${about}".`;
      const best = hits.filter((h) => sameish(h.text, hits[0].text) || h === hits[0]).slice(0, 3);
      best.forEach((f) => remove(f.id));
      return `Forgot: ${best.map((f) => f.text).join(' / ')}`;
    },
  },
  memory_list: {
    description: 'List what you remember about the user ("kamu inget apa tentang aku?", "what do you know about me?").',
    params: {},
    async run() {
      if (!enabled()) return 'Memory is switched off in Settings.';
      if (!facts.length) return 'I don\'t remember anything about the user yet.';
      return list().slice(0, 40).map((f) => `- ${f.text}`).join('\n');
    },
  },
};

module.exports = { init, observe, promptBlock, list, add, remove, clear, find, tools, applyChanges, CATEGORIES, exportState, merge, setOnChange };
