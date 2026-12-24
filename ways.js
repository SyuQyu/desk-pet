// "Simpen cara ini": ways of working the user approved of, written down once and followed the next time ("laporan
// mingguan: ambil dari kalender dan email, tabel tiga kolom, kirim docx"). A rule (rules.js) is one sentence that
// always counts; a way is a recipe that is only read when the task is of that kind: she sees the names, the steps come
// along when the words fit or when she opens it (my_ways read). Long jobs get theirs the same way.
// Nothing is saved or changed without a Yes that shows the whole text; the version before is kept.
const path = require('path');
const store = require('./store');

const MAX = 30, STEPS_MAX = 1300; // the question in Discord has to show all of it
let dir = null, ways = [], updated = 0, onChange = null;
const file = () => path.join(dir, 'data', 'ways.json');
function init(userDir) { if (dir === userDir) return; dir = userDir; const j = store.read(file()) || {}; ways = j.ways || []; updated = j.updated || 0; }
const exportState = () => ({ updated, ways });
function save(silent) { if (!silent) updated = Date.now(); store.write(file(), exportState()); if (!silent) onChange?.(exportState()); }
function merge(s) {
  if (!s || !Array.isArray(s.ways) || !(s.updated > updated)) return false;
  ways = s.ways.slice(-MAX); updated = s.updated; save(true);
  return true;
}

const STOP = new Set('yang dan atau untuk buat dari dengan sama kalau kalo aku kamu dong tolong bikin bikinin buatin the and for with from this that make please cara way ini itu ada mau lagi terus jadi biar udah bisa gak nya kayak gini gitu'.split(' '));
const words = (s) => [...new Set((String(s || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []).filter((w) => !STOP.has(w)))];
const same = (a, b) => a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)));
// How well a request fits a way: words of its name count double.
function score(w, text) {
  const t = words(text), n = words(w.name), k = words(w.when);
  const hit = (l) => l.filter((x) => t.some((y) => same(x, y))).length;
  return n.length ? (2 * hit(n)) / n.length + (k.length ? hit(k) / Math.min(k.length, 4) : 0) : 0;
}
const matching = (text, max = 2) => ways.map((w) => ({ w, s: score(w, text) })).filter((x) => x.s >= 1.5).sort((a, b) => b.s - a.s).slice(0, max).map((x) => x.w);
const show = (w) => `"${w.name}" (when: ${w.when}):\n${w.steps}`;

// For the model that picks tools, and for long jobs (which can't open one themselves, so they get what fits).
function promptBlock(text, { canRead = true } = {}) {
  if (!ways.length) return '';
  const fit = matching(text), rest = ways.filter((w) => !fit.includes(w));
  for (const w of fit) w.used = Date.now();
  return [
    fit.length ? `The user showed you how they want this kind of thing done. Follow it, unless they say otherwise now (it never replaces asking for a Yes):\n${fit.map(show).join('\n\n')}` : '',
    canRead && rest.length ? `Saved ways of working, open the one that fits with my_ways (read) before you start: ${rest.map((w) => `"${w.name}" (${w.when})`).join('; ')}.` : '',
  ].filter(Boolean).join('\n\n');
}
const SOUNDS = /\b(simpen|simpan|save|inget|ingat|hafal\w*|catat|catet|remember|pake|pakai|ikutin)\b.{0,40}\b(cara\w*|langkah\w*|prosedur\w*|format\w*|alur\w*|workflow|steps?|the way|way of|template\w*|resep\w*)\b|\bcara\b.{0,30}\b(yang (tadi|disimpen|disimpan)|kemarin|biasa(nya)?)\b|\bcaraku apa\b|\b(lain kali|next time)\b.{0,40}\b(kayak|seperti|like) (gini|gitu|this|that)\b/i;
const HINT = 'They want a way of working kept: use my_ways action save. Write it from what was really done and corrected in this conversation (it is below, with the actions you ran): a short name for the KIND of task (not the subject of this one: "caption tiktok", not "caption tiktok kopi susu"), when it applies, and numbered steps that somebody who wasn\'t here could follow, with the sources, the format, the tone and the corrections they made. No one-time facts (today\'s numbers, a date) unless they belong to the way. They see the whole text before it is saved. If nothing in the conversation shows a way of doing something, ask in one sentence which one they mean.';

const find = (what) => {
  const s = String(what || '').trim().toLowerCase(), n = /^#?(\d{1,2})$/.exec(s);
  if (n) return ways[Number(n[1]) - 1] || null;
  const exact = ways.find((w) => w.name.toLowerCase() === s);
  if (exact || !s) return exact || null;
  const q = words(s), l = ways.map((w) => ({ w, n: q.filter((x) => words(w.name).some((y) => same(x, y))).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  return l[0] && l[0].n !== l[1]?.n ? l[0].w : null;
};
const clean = (s, n) => String(s || '').trim().replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').slice(0, n);
const byName = (name) => ways.find((w) => w.name.toLowerCase() === clean(name, 60).toLowerCase()) || null;
const tools = {
  my_ways: {
    description: 'Ways of working the user wants reused: written steps for one kind of task. save: "simpen cara ini", "lain kali laporannya kayak gini", or to change one that exists (same name, the whole new text; also propose this yourself when they correct something you did by a saved way). read: open one before you do such a task. list: "cara apa aja yang kamu simpen". delete. back = the version before the last change. For one short sentence that always counts use my_rules.',
    params: {
      action: { type: 'string', enum: ['save', 'read', 'list', 'delete', 'back'] },
      name: { type: 'string', description: 'Two to five words, e.g. "laporan mingguan"' },
      when: { type: 'string', description: 'save: when to use it, one short sentence with the words the user would say' },
      steps: { type: 'string', description: `save: the numbered steps, at most ${STEPS_MAX} characters` },
    },
    required: ['action'],
    confirm({ action, name, when, steps }) {
      if (action !== 'save' || !clean(name, 60) || !clean(steps, 9999) || clean(steps, 9999).length > STEPS_MAX) return null;
      const old = byName(name);
      return `${old ? 'Ubah' : 'Simpen'} cara "${clean(name, 60)}" jadi kayak gini?\nDipakai: ${clean(when || old?.when, 160)}\n\n${clean(steps, STEPS_MAX)}`;
    },
    async run({ action, name, when, steps }) {
      if (action === 'list') return ways.length ? ways.map((w, i) => `${i + 1}. "${w.name}": ${w.when}${w.used ? ` (last used ${new Date(w.used).toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'long' })})` : ''}`).join('\n') : 'No saved ways yet. The user makes one by saying "simpen cara ini" after something went the way they like it.';
      if (action === 'save') {
        const n = clean(name, 60), s = clean(steps, 9999), old = byName(n);
        if (!n || s.length < 15) return 'Failed: a way needs a name and its steps.';
        if (s.length > STEPS_MAX) return `Failed: ${s.length} characters is too long, the user has to be able to read it at once. Make it at most ${STEPS_MAX}.`;
        if (!old && ways.length >= MAX) return `Failed: there are ${MAX} already; the user has to drop one first.`;
        const w = { id: old?.id || Math.random().toString(36).slice(2, 8), name: old?.name || n, when: clean(when || old?.when || n, 160), steps: s, at: Date.now(), ...(old?.used ? { used: old.used } : {}), ...(old ? { before: { when: old.when, steps: old.steps } } : {}) };
        ways = old ? ways.map((x) => (x === old ? w : x)) : [...ways, w];
        save();
        return `${old ? 'Changed' : 'Saved'} the way "${w.name}". It is used when: ${w.when}`;
      }
      const w = find(name);
      if (!w) return `Failed: no saved way fits "${name || ''}". ${ways.length ? `There are: ${ways.map((x) => `"${x.name}"`).join(', ')}.` : 'There are none.'}`;
      if (action === 'delete') { ways = ways.filter((x) => x !== w); save(); return `Deleted the way "${w.name}".`; }
      if (action === 'back') {
        if (!w.before) return `Failed: "${w.name}" was never changed.`;
        const now = { when: w.when, steps: w.steps };
        Object.assign(w, w.before, { before: now, at: Date.now() }); save();
        return `"${w.name}" is back to how it was before the last change:\n${w.steps}`;
      }
      w.used = Date.now(); save(true);
      return show(w);
    },
  },
};
module.exports = { init, tools, promptBlock, matching, HINT, sounds: (t) => String(t || '').length < 500 && SOUNDS.test(t), list: () => ways.slice(), exportState, merge,
  setOnChange: (fn) => { onChange = fn; }, _reset: () => { dir = null; ways = []; updated = 0; onChange = null; } };
