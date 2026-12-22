// "Bentar, aku cek kalender kamu dulu ya.": when an answer takes a while, she answers a little right away and
// follows up with the real reply. One short line after about a second (later for plain chat, which usually
// streams in by then), one more if it is still going after
// seven seconds, and then every fifteen or so, so she is never silent for long. Nothing is said when
// the reply is quicker than that, or while she waits for a Yes/No. The lines are ready-made: instant, free, and
// they only ever say she is on it, never that something is done.
const { pick } = require('./util');

const TOPICS = [
  [/\b(jadwal\w*|agenda|kalender|calendar|meetings?|rapat|acara|schedule|ada apa aja)\b/i, 'jadwal kamu', 'your calendar', /^calendar/],
  [/\b(e-?mail\w*|gmail|inbox|surel)\b/i, 'email kamu', 'your mail', /^gmail/],
  [/\b(wa|whatsapp|chat (dari|sama|terakhir)|pesan dari)\b/i, 'WA kamu', 'your WhatsApp', /^whatsapp_(unread|read|notes)/],
  [/\b(layar\w*|screen\w*|ini error)\b/i, 'layar kamu', 'your screen', /^(look_at_screen|pc_screenshot)/],
  [/\b(to-?do\w*|tugas\w*|kerjaan(ku)?)\b/i, 'daftar to-do kamu', 'your to-dos', /^todo/],
  [/\b(berita|news|harga|price|kurs|cuaca|weather|rilis|terbaru|latest|internet|online|website|browse|googl\w+|tiktok)\b/i, null, null, /^(browse_web|tiktok)/],
];
const LINES = {
  id: {
    check: ['Bentar, aku cek {x} dulu ya.', 'Oke, aku liat {x} dulu, tunggu bentar.', 'Sebentar ya, aku intip {x} dulu.'],
    search: ['Bentar, aku cariin dulu ya.', 'Hmm, aku cari dulu, tunggu bentar.', 'Oke, aku cek di internet dulu ya.'],
    reply: ['Bentar, aku susun dulu balesannya ya.', 'Oke, aku baca chat-nya dulu ya.'],
    code: ['Bentar, aku kerjain dulu ya.', 'Oke, aku coba jalanin dulu.'],
    act: ['Oke, bentar ya.', 'Siap, tunggu bentar.', 'Iya iya, bentar ya.'],
    look: ['Bentar, aku liat dulu ya.', 'Hmm, coba aku liat dulu.'],
    chat: ['Hmm, bentar ya, aku pikirin dulu.', 'Hmm... bentar, lagi mikir.'],
    still: ['Masih aku kerjain, dikit lagi ya.', 'Bentar lagi, ini masih aku urus.'],
    stillSearch: ['Masih nyari nih, bentar lagi ya.', 'Aku lagi baca-baca hasilnya, dikit lagi.'],
    long: ['Ini agak lama ya, tapi masih aku kerjain kok.', 'Sabar ya, belum kelar tapi masih jalan.', 'Masih jalan nih, aku gak ketiduran kok.', 'Dikit lagi, tungguin ya.'],
  },
  en: {
    check: ['One sec, let me check {x}.', 'Hold on, looking at {x}.'],
    search: ['One sec, let me look that up.', "Hm, I'll go find out, hold on."],
    reply: ['One sec, let me read the chat first.', 'Hold on, working out what to say.'],
    code: ['One sec, let me work on it.', "Okay, I'll try running it."],
    act: ['Okay, one sec.', 'On it, hold on.'],
    look: ['One sec, let me have a look.'],
    chat: ['Hm, give me a second to think.', 'Hmm... one moment.'],
    still: ['Still on it, almost there.', 'Still working on this one.'],
    stillSearch: ['Still looking, almost there.', 'Reading through what I found, one moment.'],
    long: ["This one takes a while, but I'm still on it.", 'Not done yet, still going.', "Still here, still working on it."],
  },
};
const ENGLISH = /\b(the|what|whats|what's|my|please|can you|could you|is|are|how|when|who|where|open|show|find|tell|give|remind|do i|i'm|check my|look)\b/i;
const INDO = /\b(aku|kamu|dong|nya|yang|ini|itu|udah|tolong|bisa|gak|nggak|ga|mau|buat|jam|lagi|apa|ada|cek|cariin|besok|kapan|gimana|sama|di|ke|ya)\b/i;
const langOf = (t) => (ENGLISH.test(t) && !INDO.test(t) ? 'en' : 'id');

// The first line for this message; tool = the first tool the model picked, when that is known already.
function lineFor(text, { action = true, images = false, tool = '' } = {}) {
  const lang = langOf(text), L = LINES[lang];
  if (images) return pick(L.look);
  if (/^whatsapp_reply/.test(tool) || /\b(bales\w*|balas\w*|reply)\b/i.test(text)) return pick(L.reply);
  if (/^(run_code|box_file)/.test(tool)) return pick(L.code);
  let hits = TOPICS.filter(([re]) => re.test(text));
  if (!hits.length && tool) hits = TOPICS.filter((t) => t[3].test(tool));
  // Setting something ("ingetin meeting besok") is not checking it.
  if (/^(set_timer|schedule_task|routine)/.test(tool) || /\b(ingetin|ingatkan|remind|catet\w*|jadwalin|kirim\w*|bilangin|send)\b/i.test(text)) return pick(L.act);
  const things = hits.map((t) => t[lang === 'en' ? 2 : 1]).filter(Boolean).slice(0, 2);
  if (things.length) return pick(L.check).replace('{x}', things.join(lang === 'en' ? ' and ' : ' sama ').replace(/ kamu sama /, ' sama ').replace(/^your (.*) and your /, 'your $1 and '));
  if (hits.length) return pick(L.search);
  return pick(action ? L.act : L.chat);
}

// Watches one turn. stop() when the reply is there (or starts to stream).
const TIMES = { action: 1000, chat: 1800, still: 7000, long: 15000 };
const MAX_LONG = 8; // after two minutes of "still on it" there is nothing new to say
function start({ text, action, images, say, times = TIMES }) {
  const lang = langOf(text);
  let tool = '', stopped = false, held = 0;
  const timers = [];
  const at = (ms, fn) => timers.push(setTimeout(() => { if (stopped || held) return; try { const p = say(fn()); p?.catch?.(() => {}); } catch {} }, ms));
  at(action || images || TOPICS.some(([re]) => re.test(text)) ? times.action : times.chat, () => lineFor(text, { action, images, tool }));
  at(times.still, () => pick(/^(browse_web|tiktok)/.test(tool) ? LINES[lang].stillSearch : LINES[lang].still));
  for (let i = 0; i < MAX_LONG; i++) at(times.still + times.long * (i + 1), () => pick(LINES[lang].long));
  return {
    tool(name) { tool = name; },
    // A question for the user is up: quiet until it is answered.
    async hold(fn) { held++; try { return await fn(); } finally { held--; } },
    stop() { stopped = true; timers.forEach(clearTimeout); },
  };
}

module.exports = { start, lineFor, langOf };
