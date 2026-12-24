// Lasting rules from corrections: "jangan gitu lagi", "mulai sekarang jawabnya pendek aja", "lain kali tanya dulu".
// Said once, followed from then on: the rules are in her system prompt, in long jobs, in what she brings up by
// herself and, when they are about that, in WhatsApp drafts. The user sees and deletes them by asking ("aturanku apa
// aja", "hapus aturan soal emoji") or in Settings → Privacy & memory. Same list on the PC and the server (sync.js).
// Every change keeps the list as it was before ("balikin aturan kemarin"); selfcheck.js looks for rules that clash.
// A rule changes how she works; it never replaces the Yes that sending, deleting or buying asks for.
const path = require('path');
const store = require('./store');

const MAX = 40, PLACES = ['everywhere', 'chat', 'whatsapp', 'jobs'];
const KEEP = 25; // versions
let dir = null, rules = [], updated = 0, onChange = null, versions = []; // [{ id, at, rules, why }]: the list before a change
const file = () => path.join(dir, 'data', 'rules.json');
function init(userDir) {
  if (dir === userDir) return;
  dir = userDir;
  const j = store.read(file()) || {};
  rules = j.rules || []; updated = j.updated || 0;
  versions = store.read(vfile()) || [];
}
const vfile = () => path.join(dir, 'data', 'rules-versions.json');
function keep(why) {
  const v = { id: Math.random().toString(36).slice(2, 7), at: Date.now(), why, rules: rules.slice() };
  versions = [...versions, v].slice(-KEEP); store.write(vfile(), versions);
  return v;
}
function save(silent) { store.write(file(), { updated, rules }); if (!silent) onChange?.(exportState()); }

const words = (s) => String(s || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
function alike(a, b) {
  const A = new Set(words(a)), B = new Set(words(b));
  if (!A.size || !B.size) return false;
  return [...A].filter((w) => B.has(w)).length / Math.min(A.size, B.size) >= 0.8;
}
function add(text, where = 'everywhere') {
  const t = String(text || '').trim().replace(/\s+/g, ' ').slice(0, 240);
  if (t.length < 4) return null;
  if (!PLACES.includes(where)) where = 'everywhere';
  const left = rules.filter((r) => !(r.where === where && alike(r.text, t))); // said again, or put differently: the new one counts
  if (left.length >= MAX) return null; // full: nothing the user taught her disappears without a word
  keep(`"${t.slice(0, 80)}" ditambah`);
  rules = left;
  const r = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text: t, where, at: Date.now() };
  rules = [...rules, r]; updated = Date.now(); save();
  return r;
}
function remove(id, why) {
  const r = rules.find((x) => x.id === id);
  if (!r) return false;
  keep(why || `"${r.text.slice(0, 80)}" dihapus`);
  rules = rules.filter((x) => x !== r);
  updated = Date.now(); save();
  return true;
}
// Several at once, as one step (selfcheck.js).
function drop(ids, why) {
  if (!rules.some((r) => ids.includes(r.id))) return false;
  keep(why);
  rules = rules.filter((r) => !ids.includes(r.id)); updated = Date.now(); save();
  return true;
}
// "last" = before the newest change, "yesterday" = as the day began, or a version id. Can itself be taken back.
const today0 = (now) => Date.parse(`${new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' })}T00:00:00+07:00`);
function restore(what = 'last', now = Date.now()) {
  const w = String(what || 'last').toLowerCase().trim();
  const v = versions.find((x) => x.id === w) || (/yesterday|kemarin|kemaren|today|hari ini/.test(w) ? versions.find((x) => x.at >= today0(now)) : /^(last|terakhir|tadi|barusan|undo)?$/.test(w) ? versions[versions.length - 1] : null);
  if (!v) return null;
  const was = rules.slice();
  keep('dibalikin');
  rules = v.rules.slice(); updated = Date.now(); save();
  return { back: rules.filter((r) => !was.some((x) => x.id === r.id)), gone: was.filter((r) => !rules.some((x) => x.id === r.id)), at: v.at };
}
const lastVersion = () => versions[versions.length - 1]?.id || '';
const list = () => rules.slice();
// By number in the list, by id, or by words from it (the one that fits best; none when two fit equally well).
function find(what) {
  const w = String(what || '').trim(), n = /^#?(\d{1,2})$/.exec(w);
  if (n) return rules[Number(n[1]) - 1] || null;
  const q = words(w), hit = rules.map((r) => ({ r, n: q.filter((x) => words(r.text).some((y) => y.startsWith(x) || x.startsWith(y))).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  return rules.find((r) => r.id === w) || (hit[0] && hit[0].n !== hit[1]?.n ? hit[0].r : null);
}
function promptBlock(where = 'chat') {
  const l = rules.filter((r) => r.where === where || (r.where === 'everywhere' && where !== 'whatsapp'));
  if (!l.length) return '';
  return `Rules the user taught you when they corrected you. Always follow them, they win over your habits and over how you did it before (they never replace asking for a Yes):\n${l.map((r) => `- ${r.text}`).join('\n')}`;
}

// Does this sound like a correction, or like "from now on"? Only then the model is asked to look for a rule.
const SOUNDS = new RegExp([
  String.raw`\b(jangan|jgn|jangn|gak usah|ga usah|nggak usah|gausah|stop|berhenti)\b.{0,80}\b(lagi|terus|mulu|melulu)\b`,
  String.raw`\b(mulai (sekarang|skrg|skrng|hari ini|besok)|lain kali|next time|from now on|ke ?depannya|seterusnya|selalu|always|setiap kali|tiap kali|every time)\b`,
  String.raw`\b(don'?t|do not|never|stop)\b.{0,80}\b(again|anymore|any more|ever)\b`,
  String.raw`\b(kan )?(udah|sudah|dah|udh) (aku |ku ?|gw |gue )?(bilang|bilangin|kasih ?tau)\b|\bi (already )?told you\b`,
  String.raw`\b(harusnya|seharusnya|mestinya) (kamu|km|lu)\b|\baku (gak|ga|nggak|kurang) suka (kalau|kalo|klo|kamu)\b`,
  String.raw`\baturan(ku|nya|mu)?\b|\brules?\b`,
].join('|'), 'i');
// "kok jawabnya panjang banget, singkat aja": a complaint about how she talks or works.
const MANNER = /\b(jawab(an)?(nya|mu)?|ngomong(nya)?|bales(an)?(nya|mu)?|suara(mu|nya)|bahasa(mu|nya)|gaya(mu| bicara)|your (answers?|replies|voice|tone)|you (talk|answer|reply))\b[^.?!]{0,60}\b(ke(panjangan|pendekan|formalan|cepetan)|(panjang|pendek|formal|kaku|cepet|lebay|cerewet|bertele) ?(banget|amat|terus|mulu)?|too (long|short|formal|much)|(singkat|pendek|santai|to the point|detail)( aja)?)\b/i;
const sounds = (t) => String(t || '').length < 600 && (SOUNDS.test(t) || MANNER.test(t));
const HINT = 'The user may be correcting how you do things, or saying how they want it from now on. A complaint about how you talk or work counts too, also without "from now on": "kok jawabnya panjang banget, singkat aja" = add "Jawab singkat aja". If so, call my_rules (action add) now, don\'t only promise it: one short sentence in the user\'s language that stands on its own; work out what "gitu" or "itu" means from the messages before. Then carry on with whatever else they asked and mention in a few words that you noted it. '
  + 'Not a rule: a one-time request, a reminder or something to do every day (set_timer, todo, schedule_task), a fact about them (memory_save), how to answer one WhatsApp contact (whatsapp_contact_rule), or a setting that has its own tool.';

const tools = {
  my_rules: {
    description: 'Your lasting rules: how the user wants you to work, learned from their corrections ("jangan gitu lagi", "mulai sekarang ...", "lain kali tanya dulu"). add: save one. list: "aturanku apa aja", "kamu udah aku ajarin apa". remove: "hapus aturan nomor 2", "aturan soal emoji gak usah lagi". history: how the list changed. restore: "balikin aturan kemarin", "aturan yang tadi balikin".',
    params: {
      action: { type: 'string', enum: ['add', 'list', 'remove', 'history', 'restore'] },
      rule: { type: 'string', description: 'add: the rule, one sentence that stands on its own, e.g. "Jawab maksimal dua kalimat kalau aku lagi di PC". remove: its number, or words from it. restore: "last" (before the newest change), "yesterday" (as it was when today began) or an id from history' },
      where: { type: 'string', enum: PLACES, description: 'add: whatsapp = only for messages written in the user\'s name; jobs = only documents and long jobs; chat = only how you talk to the user; everywhere = anything else' },
    },
    optional: ['rule', 'where'],
    async run({ action, rule, where }) {
      if (action === 'list') return rules.length ? rules.map((r, i) => `${i + 1}. ${r.text}${r.where === 'everywhere' ? '' : ` (${r.where})`}`).join('\n') : 'No rules yet. The user makes one by correcting you ("jangan gitu lagi").';
      if (action === 'history') return versions.length ? versions.slice(-10).reverse().map((v) => `[${v.id}] ${new Date(v.at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: ${v.why} (before it: ${v.rules.length} rules)`).join('\n') : 'The rules never changed yet.';
      if (action === 'restore') {
        const r = restore(rule);
        if (!r) return `Failed: ${versions.length ? /yesterday|kemarin/i.test(rule || '') ? 'nothing changed since yesterday, so there is nothing to bring back' : 'no such version; look at action history' : 'the rules never changed, so there is nothing to bring back'}.`;
        const l = (x) => x.map((y) => `"${y.text}"`).join(', ');
        return `The rules are back to how they were. ${r.back.length ? `Back again: ${l(r.back)}. ` : ''}${r.gone.length ? `Gone: ${l(r.gone)}. ` : ''}${!r.back.length && !r.gone.length ? 'That was the same list. ' : ''}[v ${lastVersion()}]`;
      }
      if (action === 'remove') {
        const r = find(rule);
        if (!r) return `Failed: not clear which rule. ${rules.length ? `There are:\n${rules.map((x, i) => `${i + 1}. ${x.text}`).join('\n')}` : 'There are none.'}`;
        remove(r.id);
        return `Rule removed: "${r.text}". [v ${lastVersion()}]`;
      }
      const r = add(rule, where);
      if (!r && rules.length >= MAX) return `Failed: there are ${MAX} rules already. Ask which one can go.`;
      return r ? `Saved as a lasting rule: "${r.text}"${r.where === 'everywhere' ? '' : ` (${r.where})`}. They can see or delete it by asking, or in Settings. [v ${lastVersion()}]` : 'Failed: what is the rule?';
    },
  },
};

// ---------- sync: the whole list, the newer one wins (like the WhatsApp watch rules) ----------
const exportState = () => ({ updated, rules });
function merge(state) {
  if (!state || !Array.isArray(state.rules) || !(state.updated > updated)) return false;
  keep('disamain sama yang di PC atau server');
  rules = state.rules.slice(-MAX); updated = state.updated; save(true);
  console.log('[rules] synced:', rules.length);
  return true;
}
module.exports = { init, PLACES, add, remove, drop, restore, updatedAt: () => updated, versions: () => versions.slice(), list, find, promptBlock, sounds, HINT, tools, exportState, merge, setOnChange: (fn) => { onChange = fn; }, _reset: () => { dir = null; rules = []; versions = []; updated = 0; onChange = null; } };
