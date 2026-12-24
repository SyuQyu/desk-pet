// How the user writes on WhatsApp, so a drafted reply reads like theirs and not like an assistant's:
//   - card: habits measured over their own messages (lower case, length, bubbles, laughs, "gw" or "aku", ...)
//   - pairs: what somebody wrote -> what the user really answered; the closest ones become the examples
//   - people: one short profile per contact (who they are to the user, tone, names used, what is going on)
//   - fixes: a draft the user changed, or answered differently themselves -> what they wrote instead
// polish() then puts a draft back into those measured habits, because models drift to neat sentences.
// Everything stays in the data folder (store.js); only the examples picked for one draft go to the AI.
const path = require('path');
const store = require('./store');

let dir = null, data = { updated: 0, samples: [], pairs: [] }, people = {}, fixes = [], sent = [];
const file = (n) => path.join(dir, 'data', n);
function init(userDir) {
  if (dir === userDir) return;
  dir = userDir;
  data = { updated: 0, samples: [], pairs: [], ...(store.read(file('wa-style.json')) || {}) };
  people = store.read(file('wa-people.json')) || {};
  fixes = store.read(file('wa-fixes.json')) || [];
  sent = store.read(file('wa-sent-by-hana.json')) || [];
}
const bubbles = (t) => String(t || '').split(/\s\/\s|\n+/).map((x) => x.trim()).filter(Boolean);

// What she sent for the user is never learned from as if the user had written it.
function noteSent(text) { sent = [...sent, ...bubbles(text)].slice(-300); store.write(file('wa-sent-by-hana.json'), sent); }
const wasSent = (t) => sent.includes(String(t).trim());

function setHistory({ samples, pairs }) {
  if (!samples?.length) return false;
  data = { updated: Date.now(), samples: samples.slice(-800), pairs: (pairs || []).slice(-600) };
  store.write(file('wa-style.json'), data);
  return true;
}

// ---------- measured habits ----------
const LAUGH = /\b(?:(?=[wk]*w)(?=[wk]*k)[wk]{3,}|awok(?:awok)*\w*|haha\w*|hehe\w*|hihi\w*|lol|lmao|anjay)\b/gi;
const EMOJI = /\p{Extended_Pictographic}/u;
const PRONOUNS = ['gw', 'gua', 'gue', 'aku', 'ak', 'saya', 'lu', 'lo', 'kamu', 'km', 'kmu'];
const top = (map, n) => Object.entries(map).sort((a, b) => b[1] - a[1]).slice(0, n).filter(([, c]) => c > 1).map(([k]) => k);
function card(texts) {
  const list = texts.filter(Boolean);
  if (list.length < 5) return null;
  const share = (f) => list.filter(f).length / list.length;
  const len = list.map((t) => t.split(/\s+/).length).sort((a, b) => a - b);
  const laughs = {}, pron = {}, freq = {};
  for (const t of list) {
    for (const m of t.matchAll(LAUGH)) { const k = m[0].toLowerCase().slice(0, 10); laughs[k] = (laughs[k] || 0) + 1; }
    for (const w of t.toLowerCase().split(/[^a-z0-9']+/)) {
      if (PRONOUNS.includes(w)) pron[w] = (pron[w] || 0) + 1;
      else if (w.length > 1) freq[w] = (freq[w] || 0) + 1;
    }
  }
  return {
    n: list.length,
    lower: share((t) => /^[^\p{Lu}]*$/u.test(t.slice(0, 1))),
    period: share((t) => /[^.]\.$/.test(t)),
    comma: share((t) => t.includes(',')),
    emoji: share((t) => EMOJI.test(t)),
    question: share((t) => t.includes('?')),
    median: len[Math.floor(len.length / 2)], long: len[Math.floor(len.length * 0.9)],
    laughs: top(laughs, 4), pronouns: top(pron, 4), words: top(freq, 30),
  };
}
const pct = (x) => `${Math.round(x * 100)}%`;
function cardText(c) {
  if (!c) return '';
  return [
    `Measured over ${c.n} of their messages: usually ${c.median} words, rarely over ${c.long};`,
    `${pct(c.lower)} start in lower case; ${pct(c.period)} end with a full stop; ${pct(c.comma)} have a comma; ${pct(c.emoji)} have an emoji.`,
    c.pronouns.length ? `Words for "I/you": ${c.pronouns.join(', ')}.` : '',
    c.laughs.length ? `Laughs like: ${c.laughs.join(', ')}.` : 'They hardly ever write a laugh.',
    c.words.length ? `Words they use a lot: ${c.words.join(', ')}.` : '',
  ].filter(Boolean).join(' ');
}

// ---------- examples ----------
const words = (s) => new Set(String(s || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter((w) => w.length > 1));
function likeness(a, b) {
  const A = words(a), B = words(b);
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.sqrt(A.size * B.size);
}
// The real answers closest to what was just said: same person first, then alike messages from others.
function examples(chatId, said, max = 14, pairs = data.pairs) {
  return pairs
    .map((p, i) => ({ p, s: likeness(p.them, said) + (p.chatId === chatId ? 0.6 : 0) + (i / pairs.length) * 0.05 }))
    .sort((a, b) => b.s - a.s).slice(0, max).map((x) => x.p).reverse(); // the best one last, nearest the question
}

// Everything draftReply needs for this chat. before = only what was known at that time (practice.js: an old message
// is answered again, so neither its real answer nor anything later may be seen).
function forChat(chatId, said, { before = 0 } = {}) {
  const then = (l) => (before ? l.filter((x) => x.at && x.at < before) : l);
  const samples = then(data.samples);
  const same = samples.filter((m) => m.chatId === chatId).map((m) => m.text);
  const other = samples.filter((m) => m.chatId !== chatId).map((m) => m.text);
  const c = card(same.length >= 12 ? same : [...other.slice(-150), ...same]);
  return {
    same, other, card: c, cardText: cardText(c), person: people[chatId] ? { ...people[chatId], ...(before ? { now: '' } : {}) } : null, pairs: examples(chatId, said, 14, then(data.pairs)),
    fixes: then([...fixes]).sort((a, b) => (b.chatId === chatId) - (a.chatId === chatId) || b.at - a.at).slice(0, 6),
  };
}

// ---------- people ----------
// Due when there is none, or the chat moved on by 25 messages and it's over two days old.
function personDue(chatId, lastAt) {
  const p = people[chatId];
  if (!p) return true;
  return Date.now() - p.updated > 2 * 86400000 && (lastAt || 0) > p.updated;
}
function setPerson(chatId, name, j) {
  const s = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
  if (!j || !(j.relation || j.tone)) return null;
  people[chatId] = {
    name, relation: s(j.relation, 120), tone: s(j.tone, 200), calls: s(j.calls, 100), now: s(j.now, 300), avoid: s(j.avoid, 160),
    ...(people[chatId]?.rule ? { rule: people[chatId].rule } : {}), updated: Date.now(),
  };
  store.write(file('wa-people.json'), people);
  return people[chatId];
}
function setRule(chatId, name, rule) {
  people[chatId] = { ...(people[chatId] || { name, updated: 0 }), name, rule: String(rule || '').slice(0, 200) || undefined };
  store.write(file('wa-people.json'), people);
}
const personText = (p) => [
  p.relation && `Who: ${p.relation}`, p.tone && `How the user talks to them: ${p.tone}`, p.calls && `Names used: ${p.calls}`,
  p.now && `Going on: ${p.now}`, p.avoid && `Careful: ${p.avoid}`, p.rule && `The user's rule for this person (always follow): ${p.rule}`,
].filter(Boolean).join('\n');

// ---------- learning from what the user wrote instead ----------
// practice: from practice.js, not from the user; only a few of those are kept, so they never push out the real ones.
function learn({ chatId, them, draft, wrote, practice = false }) {
  const norm = (t) => String(t || '').toLowerCase().replace(/\s+/g, ' ').trim();
  if (!wrote || norm(wrote) === norm(draft)) return false;
  fixes.push({ chatId, them: String(them).slice(0, 300), draft: String(draft).slice(0, 300), wrote: String(wrote).slice(0, 300), at: Date.now(), ...(practice ? { practice: true } : {}) });
  const room = Math.max(0, Math.min(12, 60 - fixes.filter((f) => !f.practice).length));
  const drills = room ? fixes.filter((f) => f.practice).slice(-room) : [];
  fixes = fixes.filter((f) => !f.practice || drills.includes(f)).slice(-60);
  store.write(file('wa-fixes.json'), fixes);
  return true;
}

// ---------- safety ----------
// Money, codes, contracts, health, emergencies: never answered on her own, even for auto-reply contacts.
const SENSITIVE = /\b(otp|kode|pin|password|sandi|transfer\w*|tf|rek|rekening|norek|pinjam\w*|minjem\w*|utang|hutang|bayar\w*|duit|uang|dana|gaji|invoice|tagihan|kontrak|contract|payment|loan|deadline|asap|urgent|darurat|emergency|penting|rumah sakit|rs|sakit|kecelakaan|meninggal|polisi|putus|nikah|resign)\b|\brp\s?\d|\b\d+\s?(rb|ribu|jt|juta|k)\b/i;
const sensitive = (text) => SENSITIVE.test(String(text || ''));

// Questions about the user's own here and now: where they are, what they're doing, whether they ate, will come or
// have done it. Models answer these with something likely, so it isn't left to them to notice.
const PERSONAL = /\b(di ?mana|dmn|dmna|lg apa|lagi apa|ngapain|sibuk|(udah|udh|sudah|dah) \w+( \w+)? (belum|blm|blom|belom|gak|ga)|(udah|udh) (makan|mandi|tidur|bangun|sampe|sampai|pulang|otw)|jadi (gak|ga|nggak|kan)|jadinya|bisa (gak|ga|nggak)|mau (gak|ga|nggak)|ikut (gak|ga|nggak)|kapan|jam (berapa|brp|brapa)|where are you|wyd|are you (free|coming|busy))\b|\b(yuk|yok|kuy|ayo)\b/i;
const personal = (text) => PERSONAL.test(String(text || ''));

// ---------- the draft, back in their habits ----------
function polish(text, c) {
  let parts = bubbles(String(text || '').replace(/^["'`“”]+|["'`“”]+$/g, ''));
  if (!parts.length) return '';
  if (c) {
    parts = parts.map((t) => {
      let x = t;
      if (c.lower > 0.6 && /^\p{Lu}[\p{Ll}\s,]/u.test(x)) x = x[0].toLowerCase() + x.slice(1);
      if (c.emoji < 0.03) x = x.replace(/\s*(?:\p{Extended_Pictographic}|\u200d|\ufe0f)+/gu, '').trim();
      if (c.period < 0.1) x = x.replace(/([^.])\.$/, '$1');
      return x;
    }).filter(Boolean);
  }
  return parts.slice(0, 4).join(' / ');
}

module.exports = { init, setHistory, noteSent, wasSent, bubbles, card, cardText, examples, forChat, personDue, setPerson, setRule, personText, learn, sensitive, personal, polish, likeness,
  age: () => Date.now() - data.updated, _state: () => ({ data, people, fixes }), _reset: () => { dir = null; } };
