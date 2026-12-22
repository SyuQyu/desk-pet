// Lasting rules from corrections: "jangan gitu lagi", "mulai sekarang jawabnya pendek aja", "lain kali tanya dulu".
// Said once, followed from then on: the rules are in her system prompt, in long jobs, in what she brings up by
// herself and, when they are about that, in WhatsApp drafts. The user sees and deletes them by asking ("aturanku apa
// aja", "hapus aturan soal emoji") or in Settings → Privacy & memory. Same list on the PC and the server (sync.js).
// A rule changes how she works; it never replaces the Yes that sending, deleting or buying asks for.
const path = require('path');
const store = require('./store');

const MAX = 40, PLACES = ['everywhere', 'chat', 'whatsapp', 'jobs'];
let dir = null, rules = [], updated = 0, onChange = null;
const file = () => path.join(dir, 'data', 'rules.json');
function init(userDir) {
  if (dir === userDir) return;
  dir = userDir;
  const j = store.read(file()) || {};
  rules = j.rules || []; updated = j.updated || 0;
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
  rules = rules.filter((r) => !(r.where === where && alike(r.text, t))); // said again, or put differently: the new one counts
  const r = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text: t, where, at: Date.now() };
  rules = [...rules, r].slice(-MAX); updated = Date.now(); save();
  return r;
}
function remove(id) {
  const n = rules.length;
  rules = rules.filter((r) => r.id !== id);
  if (rules.length === n) return false;
  updated = Date.now(); save();
  return true;
}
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
    description: 'Your lasting rules: how the user wants you to work, learned from their corrections ("jangan gitu lagi", "mulai sekarang ...", "lain kali tanya dulu"). add: save one. list: "aturanku apa aja", "kamu udah aku ajarin apa". remove: "hapus aturan nomor 2", "aturan soal emoji gak usah lagi".',
    params: {
      action: { type: 'string', enum: ['add', 'list', 'remove'] },
      rule: { type: 'string', description: 'add: the rule, one sentence that stands on its own, e.g. "Jawab maksimal dua kalimat kalau aku lagi di PC". remove: its number, or words from it' },
      where: { type: 'string', enum: PLACES, description: 'add: whatsapp = only for messages written in the user\'s name; jobs = only documents and long jobs; chat = only how you talk to the user; everywhere = anything else' },
    },
    optional: ['rule', 'where'],
    async run({ action, rule, where }) {
      if (action === 'list') return rules.length ? rules.map((r, i) => `${i + 1}. ${r.text}${r.where === 'everywhere' ? '' : ` (${r.where})`}`).join('\n') : 'No rules yet. The user makes one by correcting you ("jangan gitu lagi").';
      if (action === 'remove') {
        const r = find(rule);
        if (!r) return `Failed: not clear which rule. ${rules.length ? `There are:\n${rules.map((x, i) => `${i + 1}. ${x.text}`).join('\n')}` : 'There are none.'}`;
        remove(r.id);
        return `Rule removed: "${r.text}".`;
      }
      const r = add(rule, where);
      return r ? `Saved as a lasting rule: "${r.text}"${r.where === 'everywhere' ? '' : ` (${r.where})`}. They can see or delete it by asking, or in Settings.` : 'Failed: what is the rule?';
    },
  },
};

// ---------- sync: the whole list, the newer one wins (like the WhatsApp watch rules) ----------
const exportState = () => ({ updated, rules });
function merge(state) {
  if (!state || !Array.isArray(state.rules) || !(state.updated > updated)) return false;
  rules = state.rules.slice(-MAX); updated = state.updated; save(true);
  console.log('[rules] synced:', rules.length);
  return true;
}
module.exports = { init, add, remove, list, find, promptBlock, sounds, HINT, tools, exportState, merge, setOnChange: (fn) => { onChange = fn; }, _reset: () => { dir = null; rules = []; updated = 0; onChange = null; } };
