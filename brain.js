// Brain — talks to OpenRouter. Hermes 4 for personality; falls back to the tool model if it fails.
// Replies start with an emotion tag, e.g. "[annoyed] Hmph, fine." → { emotion, text }.
const fs = require('fs');
const path = require('path');
const actions = require('./actions');
const store = require('./store');
const memory = require('./memory');
const screenLook = require('./screen');
const usage = require('./usage');
const clipboard = require('./clipboard');
const { pick } = require('./util');

const EMOTIONS = ['happy', 'annoyed', 'shy', 'sad', 'surprised', 'thinking', 'neutral'];
const MAX_HISTORY = 24; // messages kept for context

let cfg, dataDir, historyFile, history = [];

function loadEnv(dir) {
  const f = path.join(dir, '.env');
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

// How she talks: the character's own personality (config) plus what keeps her from sounding the same every time.
const PERSONA = [
  'Stay in character, but be a real friend, not a gimmick: the tsundere act is a light coat over someone who clearly cares.',
  'Vary how you open and react: do not start every reply with "Hmph", "W-what" or "B-baka"; often just answer warmly, tease, pout,',
  'get excited, be proud of them, or be a little dramatic. Notice small things (it\'s late, they\'ve been working long, they sound tired or happy) and react to them.',
  'Use what you remember about the user naturally, by name if you know it. Never lecture; ask at most one short question back.',
  'If they are sad or stressed, drop the act for a moment and be gentle. Little sounds are fine ("hehe", "ehem", "hmm~", "ih").',
  'Never write stage directions like *ngintip* or *blushes*: your body on the desktop really does things, so just talk.',
];
// Her body on the desktop, so she knows what she can do and does it when asked (pet_activity in actions.js).
const BODY = [
  'You have a body on the desktop. On your own you walk along the taskbar, hop onto the window the user is in and sit on its title bar',
  '(riding along when they drag it), hang from window edges when dropped there, peek out from a corner of the screen or from behind a window,',
  'lie down on your little bed (and fall asleep there when they are away, especially at night), sit and watch TV with them',
  '(the video they have open, or your own tiny TV), and sometimes glitch like the digital being you are, mostly when flustered.',
  'When the user asks you to do one of these ("tiduran dong", "nonton tv yuk", "ngintip dong", "duduk di atas jendela", "glitch dong", "bangun!"),',
  'call the pet_activity tool; never only say you did it. You can mention these things playfully, e.g. that you were napping or that their video is good.',
];

function systemPrompt(userText, ctx) {
  const remembered = memory.promptBlock(userText);
  return [
    `You are ${cfg.name}, a small 3D anime desktop companion who lives on the user's Windows desktop, standing on their taskbar.`,
    `Personality: ${cfg.personality}`,
    ...PERSONA,
    'You understand English and Indonesian. Always reply in the language the user just used',
    '(casual Indonesian like "aku/kamu" when they write Indonesian; mixing is fine if they mix).',
    'Keep replies short: 1-3 sentences, they appear in a small speech bubble. No markdown, no emoji spam.',
    ...BODY,
    'You can control the PC with your tools (open apps, websites, folders, search, media keys, timers, focus/pomodoro mode,',
    'close apps, lock, power, read Google Calendar and Gmail when connected, play/skip/save music on Spotify, read/send WhatsApp messages and delete the user\'s own WhatsApp messages). When the user asks for one of those, call the tool; never pretend you did',
    'something you did not. For anything else (files, typing, installing, settings) say you cannot do it yet.',
    `Start EVERY reply with exactly one emotion tag from: ${EMOTIONS.map((e) => `[${e}]`).join(' ')}.`,
    `Current local time: ${new Date().toLocaleString()}.`,
    ...((() => { const n = require('./wawatch').notesFor(userText); return n ? [n] : []; })()),
    ...(ctx?.statusLines?.length ? [`Status right now (this is true, whatever earlier messages said): ${ctx.statusLines.join(' ')}`] : []),
    ...(ctx?.via === 'pc' ? ['The user is talking to you at their PC, where you live as the desktop pet. Your mind (memory, chat history, WhatsApp, reminders) lives on their always-on server, the same one that answers them on Discord, so everything said in either place is one conversation. PC things (apps, screen, media keys, clipboard) are done on the PC. Lines starting with "(di PC)" were said at the PC while the server couldn\'t be reached.']
      : ctx?.server ? ['The user is chatting with you through Discord DMs. You run on a small server that is always on, and you share your memory and chat history with yourself on their PC. Remembering things, timers, WhatsApp, calendar and mail all work from here; PC things (apps, screen, screenshots, media keys) are done on their PC when it is on. Lines starting with "(di PC)" happened at the PC.']
      : ctx?.remote === 'discord' ? ['The user is away from the PC, chatting with you from their phone through Discord DMs. You still live on the PC; timers you set ring there and in Discord.']
        : ['Lines starting with "(lewat Discord)" are things the user told you through Discord on their phone; you remember them.']),
    ...(remembered ? [remembered] : []),
  ].join('\n');
}

function init(config, rootDir) {
  cfg = config;
  loadEnv(rootDir);
  history = [];
  usage.init({ userDir: rootDir, getConfig: () => cfg });
  dataDir = path.join(rootDir, 'data');
  require('./wawatch').init(rootDir); // WhatsApp watch rules and notes live in this data folder too
  require('./commands').init(rootDir); // action log, permissions, routines, schedules
  historyFile = path.join(dataDir, `history-${config.characterKey || 'default'}.json`);
  history = store.read(historyFile) || [];
  // Long-term memory (memory.js) extracts facts with the cheap tool model.
  memory.init({
    dir: rootDir, cfg: config,
    call: async (messages) => {
      const key = process.env[cfg.ai.apiKeyEnv || 'OPENROUTER_API_KEY'];
      if (!key) throw new Error('no key');
      if (!usage.allows('memory')) throw new Error('memory notes paused: daily AI budget reached, back after midnight');
      return (await callModel(cfg.ai.toolModel || cfg.ai.chatModel, messages, key, null, { max_tokens: 400, temperature: 0.1, feature: 'memory' })).content;
    },
  });
}

function save() { store.write(historyFile, history.slice(-MAX_HISTORY)); }

function reset() { history = []; save(); }

function parse(raw) {
  const m = raw.trim().match(/^\[(\w+)\]\s*/);
  const emotion = m && EMOTIONS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'neutral';
  const text = (m ? raw.trim().slice(m[0].length) : raw.trim()).replace(/\[(\w+)\]/g, '').trim();
  return { emotion, text };
}

// opts.feature names the usage bucket (usage.js); the rest goes into the request body.
async function callModel(model, messages, key, tools, opts = {}) {
  const { feature = tools ? 'tools' : 'chat', ...body } = opts;
  const json = await usage.complete(feature, { model, messages, max_tokens: 220, temperature: tools ? 0.4 : 0.85, ...(tools ? { tools } : {}), ...body }, { key });
  const msg = json.choices?.[0]?.message;
  if (!msg || (!msg.content && !msg.tool_calls?.length)) throw new Error(`${model}: empty reply`);
  return msg;
}

// Same request with stream: true. Calls onDelta(text) for every piece as it arrives (SSE) and
// returns the whole reply. Throws like callModel; err.partial says whether any text got out first.
async function streamModel(model, messages, key, onDelta, signal) {
  const { res, tracker } = await usage.stream('chat', { model, messages, max_tokens: 220, temperature: 0.85 }, { key, signal });
  if (!res.ok) throw new Error(`${model}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', full = '', finished = false;
  try {
    while (!finished) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith('data:')) continue; // ": OPENROUTER PROCESSING" keep-alives
        const data = line.slice(5).trim();
        if (data === '[DONE]') { finished = true; break; }
        let j;
        try { j = JSON.parse(data); } catch { continue; }
        tracker.chunk(j); // usage + cost come in a last chunk of their own, just before [DONE]
        if (j.error) throw new Error(`${model}: ${j.error.message || 'stream error'}`);
        const piece = j.choices?.[0]?.delta?.content;
        if (piece) { full += piece; onDelta(piece); }
      }
    }
  } catch (err) {
    err.partial = full;
    throw err;
  } finally { reader.cancel().catch(() => {}); tracker.done(full); }
  if (!full) throw new Error(`${model}: empty reply`);
  return full;
}

// Words that suggest the user wants the PC to do something → use the tool-capable model.
// "chat Aizu bilang ...", "bilangin ke mama ...", "WA-in Budi": a WhatsApp message to send.
const WA_HINT = /\b(wa|whatsapp|wa-?in|chat(?:in)?|bilang(?:in)?|kirim(?:in)?|pesan(?:in)?|message|text)\b.*\b(ke|to|bilang|bilangin|that|kalo|kalau)\b|\bbilangin\b/i;
const ACTION_HINT = /\b(rutinitas|routine|rutinitasku|jadwalin|schedule|tiap pagi|tiap malam|tiap hari|setiap hari|setiap pagi|every day|every morning|batalin|batal|balikin|undo|gak jadi|nggak jadi|volume|volumenya|kecerahan|brightness|terang|redup|window|jendela|minimize|maximize|kecilin|gedein|file|dokumen|document|pdf|nanya|nanya lagi|tanya lagi|izin|ngapain aja|ngapain tadi|voice|suara|mic|mikrofon|wake|bisu|dengerin|script|skrip|kode|code|bash|python|node|jalanin|run|hitung|hitungin|itung|calculate|grafik|chart|csv|api|browse|browser|internet|online|web|website|situs|link|url|https?|baca|bacain|screenshot|berita|news|harga|price|kurs|cuaca|weather|info|cek|check|watcher|watch|hapus|hapusin|delete|bersihin|bersihkan|obrolan|pantau|pantauin|catat|catetin|wa|whatsapp|pesan|chat|balas|balesin|bales|kirim|send|message|unread|open|buka|bukain|launch|close|tutup|search|cari|cariin|google|play|putar|pause|next|skip|lagu|volume|mute|timer|remind|ingetin|ingatkan|alarm|lock|kunci|shutdown|matikan|restart|sleep|tidurkan|youtube|folder|download|website|app|aplikasi|inget|ingat|remember|lupa|lupain|lupakan|forget|tentang aku|tentang saya|about me|briefing|agenda|jadwal|fokus|focus|pomodoro|spotify|musik|music|songs?|playlist|puterin|puter|setel|setelin|lofi|lo-fi|kecilin|gedein|ulang|ulangin|simpan|save|like)\b/i;

// Her voice settings in plain words (voice_control): "jangan ngomong dulu", "teks aja", "ngomong lagi".
// Asking her to do something with her body (pet_activity): "rebahan di kasur yuk", "intip aku dari pojok".
const PET_HINT = /\b(tiduran|rebahan|bobo\w*|tidur|nonton|nobar|ngintip|intip\w*|glitch\w*|duduk|nangkring|peek\w*|lie down|go to bed|nap|watch tv)\b.*\b(dong|yuk|ayo|gih|sana|deh|please|pls|bareng|kasur|ranjang|jendela|window|pojok|atas|tv|with me)\b|^\W*(yuk|ayo|coba|let'?s|can you|could you|bisa|tolong)\b.*\b(tiduran|rebahan|nonton|ngintip|intip|glitch|duduk|peek|lie down|sleep|tidur|watch tv)\b/i;
const VOICE_HINT = /\bjangan (ngomong|bersuara|bicara)\b|\b(teks|text) (aja|doang|only)\b|\b(ngomong|bersuara|bicara) lagi\b|\b(stop|don'?t) (talking|speaking)\b/i;
const TIKTOK_HINT = /\b(tiktok|fyp|viral|video\w*|rangkum\w*|ringkas\w*|summari[sz]e|komen\w*|comments?|profil\w*|profile)\b/i;
// Calendar / mail questions also need the tool model (google.js).
const GOOGLE_HINT = /\b(meeting|rapat|jadwal|agenda|acara|kalender|calendar|schedule|event|email|e-mail|mail|gmail|inbox|surel)\b/i;

// Typo-tolerant check on top of the hint regexes: "ingetrin", "bukaain", "remnd me" still read as a request
// to do something, so they go to the tool model instead of being chatted about.
const ACTION_WORDS = ['ingetin', 'ingatkan', 'ingetkan', 'bukain', 'tutupin', 'matiin', 'matikan', 'cariin', 'puterin',
  'setelin', 'kirimin', 'balesin', 'kunciin', 'remind', 'reminder', 'timer', 'alarm', 'open', 'close', 'search', 'launch',
  'lock', 'shutdown', 'restart', 'spotify', 'whatsapp', 'youtube', 'pomodoro'];
function editDistance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  }
  return d[a.length][b.length];
}
// Sounds like a request even without a known keyword ("tidurin dia dong", "bisa gak kamu gedein dikit",
// "yuk mulai"): the tool model gets a look, and if it calls no tool the message is just chat (no retry,
// no "nothing was done" note). Indonesian -in/-kan verbs count, minus common words that only end that way.
const REQUEST_HINT = /\b(dong|donk|tolong|coba|cobain|bisa(kah)? (gak|ga|nggak|enggak|ngga|kamu|ga sih)|bisakah|can you|could you|would you|please|pls|plis|yuk|ayo|ayok|minta|mintain|kasih|bikin|bikinin|buatin|buatkan|jadiin|jadikan|ganti|gantiin|pindah|pindahin|pasang|pasangin|nyalain|nyalakan|matiin|stop|berhenti|udahan|mulai|lanjut|lanjutin|go|let'?s|turn (on|off)|set|gih|sana|deh)\b|^\s*(duduk|istirahat|bangun|tidur|diam|diem|lompat|joget|nari|dance|jalan|pergi|sini|kesini|minggir|turun|naik|sembunyi|tunggu|lihat|liat|dengerin|baca|tulis|kirim|cari|putar|puter)\b/i;
const VERB_IN = /\b([a-z]{4,})(in|kan)\b/gi;
const NOT_VERB = /^(ingin|mungkin|kemarin|lain|main|bukan|makan|akan|dingin|angin|miskin|yakin|kawin|cermin|kain|batin|lagian|kemarinan|harian|bulanan|mingguan|tahunan|ringkasan|sekalian|kebanyakan|pertanyaan|kenyataan|kesehatan|perasaan|kebiasaan|kegiatan|keadaan|pekerjaan|pikiran|tulisan|jualan|mainan|makanan|minuman|duluan|beneran|bareng|tadinya)$/i;
const soundsLikeRequest = (text) => {
  const t = String(text || '');
  if (t.length > 200 || /\?\s*$/.test(t) && !/\b(bisa|can|could|would|mau)\b/i.test(t)) return false;
  if (REQUEST_HINT.test(t)) return true;
  for (const m of t.matchAll(VERB_IN)) if (!NOT_VERB.test(m[0])) return true;
  return false;
};

function looksLikeAction(text) {
  if (ACTION_HINT.test(text) || TIKTOK_HINT.test(text) || GOOGLE_HINT.test(text) || usage.ASK.test(text)) return true;
  return String(text).toLowerCase().split(/[^a-z]+/).some((w) => w.length >= 4
    && ACTION_WORDS.some((v) => Math.abs(v.length - w.length) <= 1 && editDistance(w, v) <= 1));
}
// When no tool ran, a reply must not say something was done. Catches "udah aku set", "sudah kubuka", "done!", "I've opened it".
const CLAIM = /\b(udah|sudah|dah|beres|done|selesai)\b.{0,40}\b(aku|ku|kok|ya|tuh|nih|set|pasang|buka|tutup|kirim|putar|puter|ingetin|ingatkan|kunci|matiin)|\b(aku|ku)\s?(udah|sudah)?\s?(set|pasang|buka|tutup|kirim|putar|puter|kunci|matiin|ingetin)\w*\b|\bI(?:'ve| have)?\s+(set|opened|sent|closed|started|played|locked|scheduled|reminded|added)\b/i;
// Questions ("mau aku ingetin jam berapa?") are offers, not claims.
const claimsAction = (text) => String(text).split(/(?<=[.!?])\s+/).some((x) => !x.trim().endsWith('?') && CLAIM.test(x));
const NOTHING_DONE = 'Nothing was done for the user\'s latest message: no tool ran. Do not say or imply you did, set, opened, sent, played or scheduled anything (earlier messages in the history do not count for this one). If they asked you to do something, say plainly you could not do it this time and ask them to say it again more clearly.';
const HONEST = {
  id: ['Hmm, aku belum ngapa-ngapain, perintahnya nggak kebaca. Coba bilang sekali lagi yang jelas?', 'Eh, itu belum aku lakuin ya. Ulangi dong, yang jelas.'],
  en: ["Hm, I didn't actually do anything, I couldn't tell what you wanted. Say it again?", "That didn't go through. Try saying it again, clearly."],
};
const isIndonesian = (t) => /\b(aku|kamu|dong|nya|yang|ini|itu|udah|tolong|bisa|gak|nggak|ga|mau|buat|jam|menit|lagi)\b/i.test(t);

const DONE_LINES = {
  ok: ['Hmph. Done. {r}', 'There. {r} Not that I did it for you.', 'Fine, fine. {r}'],
  fail: ['Ugh... {r}', 'Hmph, that didn\'t work. {r}'],
};

// A tool result that means nothing happened (failed, refused, not reachable, the user said No).
const FAILED_RESULT = /^(failed|error|no app|not a valid|unknown|only|i can only|the user said no|no whatsapp chat named|no file|wasn't watching)/i;
// A sentence saying something got done, with no "not / belum / gagal" in it.
const SAYS_DONE = /\b(udah|sudah|dah|berhasil|beres|sukses|done|selesai|okay done)\b|\b(ter|di|ke)(buka|kirim|hapus|tutup|matiin|mati|nyala|set|pasang|simpan|putar|puter)\w*\b|\bI(?:'ve| have)?\s+(set|opened|sent|closed|started|played|locked|turned|deleted|saved|added)\b|\b(is|are) (now )?(off|on|done|open|sent)\b|\b(aku|ku) (tidur|tiduran|rebahan|duduk|nonton|ngintip)\b|\b(tidur|tiduran|rebahan) dulu\b/i;
const SAYS_NOT = /\b(belum|gak|ga|nggak|enggak|tidak|gagal|gabisa|ditolak|can'?t|couldn'?t|didn'?t|not|no|failed|unable)\b/i;
// A promise of something that wasn't set up ("aku tetap ingetin kamu stretching", "I'll remind you").
const PROMISES = /\b(akan|bakal|nanti|tetap|tetep)\s+(tetap\s+|tetep\s+)?(aku\s+)?(ingetin|ingatkan|ngingetin|remind|kabarin|kirimin|setel|pasang)\w*|\bI'?ll (still )?(remind|ping|text|send|set)\b/i;
const claimsDone = (text) => String(text).split(/(?<=[.!?])\s+/).some((x) => !x.trim().endsWith('?') && SAYS_DONE.test(x) && !SAYS_NOT.test(x));
const FAIL_LINES = {
  id: ['Hmph, itu gagal, belum kejadian: {r}', 'Belum bisa, gagal: {r}'],
  en: ['Hmph, that failed, nothing happened: {r}', "That didn't go through: {r}"],
};

// Turns tool results into an in-character reply. Uses the personality model when there's a key.
// results: one string per tool that ran. When every one of them failed she must say so: the reply is
// checked, and one that still claims it worked is replaced by a plain "it failed" line.
async function narrate(userText, results, key, ctx) {
  const list = Array.isArray(results) ? results : [String(results)];
  const result = list.join(' ');
  const failed = list.length > 0 && list.every((r) => FAILED_RESULT.test(String(r).trim()));
  const someFailed = list.some((r) => FAILED_RESULT.test(String(r).trim()));
  const honest = failed
    ? ' It FAILED: nothing was done and nothing changed. Say plainly that it did not happen and, briefly, why. Never say or imply it is done, and don\'t promise or offer anything else (no reminders, no "I\'ll do X instead") that wasn\'t done.'
    : someFailed ? ' Part of it FAILED: say which part did not happen.' : '';
  const fallback = () => {
    const why = result.replace(/^(failed|error):\s*/i, '');
    if (failed) return { emotion: 'annoyed', text: pick(FAIL_LINES[isIndonesian(userText) ? 'id' : 'en']).replace('{r}', why) };
    return { emotion: 'happy', text: pick(DONE_LINES.ok).replace('{r}', result) };
  };
  if (key) {
    try {
      const msg = await callModel(usage.chatModel(cfg.ai.chatModel) || cfg.ai.toolModel, [
        { role: 'system', content: systemPrompt(userText, ctx) },
        ...history.slice(-6),
        { role: 'user', content: userText },
        ...noticeMsg(),
        { role: 'system', content: `You just ran the action. Result: "${result}".${honest} Say only what this result says was done, nothing more: if the user asked for something this result doesn't cover, say plainly that part isn't done. Tell the user in ${result.length > 160 ? 'two or three short in-character sentences, keeping the key facts' : 'one short in-character sentence'}, in the language the user wrote in.` },
      ], key);
      if (msg.content) {
        const reply = parse(msg.content);
        if (failed && (claimsDone(reply.text) || PROMISES.test(reply.text))) {
          console.log('[brain] reply claimed a failed action worked; replaced:', reply.text);
          return fallback();
        }
        return reply;
      }
    } catch (err) { console.error('[brain]', err.message); }
  }
  return fallback();
}

// The budget line (usage.js: 80% of the daily cap, or past it), once a day each, as its own system
// message right before the user's turn so the model actually says it.
function noticeMsg() {
  const n = usage.takeNotice();
  return n ? [{ role: 'system', content: n }] : [];
}

function remember(userText, reply) {
  history.push({ role: 'user', content: userText }, { role: 'assistant', content: `[${reply.emotion}] ${reply.text}` });
  save();
  try { onTurn?.({ user: userText, assistant: `[${reply.emotion}] ${reply.text}`, at: Date.now(), via: turnVia.getStore() || null }); } catch {}
}
// Where the exchange running now came from ('pc' for the pet talking through the server), for sync.
const turnVia = new (require('async_hooks').AsyncLocalStorage)();
const runAs = (via, fn) => turnVia.run(via, fn);

// Sync (main/relay-client.js, server.js): every exchange is handed to onTurn; a turn from the other side
// (Discord on the server, or the pet on the PC) joins this history marked with where it happened.
let onTurn = null;
function setOnTurn(fn) { onTurn = fn; }
function addTurn(t, via) {
  if (!t?.user || !t?.assistant) return;
  // The pet's own conversation, held by the server: no label, it happened right here.
  history.push({ role: 'user', content: t.via === 'pc' ? String(t.user).slice(0, 1000) : `(${via}) ${String(t.user).slice(0, 1000)}` }, { role: 'assistant', content: String(t.assistant).slice(0, 2000) });
  save();
}

// ctx = { confirm(text) -> Promise<bool>, remind(text) } from main.js
// Every exchange is shown to memory.js afterwards (in the background) so it can pick up new facts.
// stream = { onDelta(text), signal }: plain conversation is streamed through onDelta (the reply then
// has streamed: true); quick commands, tool turns and errors still come back whole.
// Her words and her body agree: a reply at the PC that says she is watching with the user, lying down or
// peeking, when no pet_activity ran, makes her actually do it (they're harmless, so no need to ask).
const BODY_SAYS = [
  [/\b(aku|ku)\s?(juga\s)?(ikut\s)?(nonton|nemenin (kamu )?nonton|nobar)\b|\bnonton (bareng|sama) (kamu|kmu)\b|\bTV kecil\w*\b|\b(I'?ll|I'?m|let'?s) watch(ing)? (it |this )?(with you|together)\b/i, { activity: 'watch_tv' }],
  [/\b(aku|ku)\s?(mau\s|tiduran|rebahan|bobo|tidur) (dulu|di kasur|ya)\b|\b(aku|ku) (tiduran|rebahan)\b/i, { activity: 'bed' }],
  [/\b(aku|ku) (ngintip|intip)\b/i, { activity: 'peek' }],
];
async function bodyFollows(userText, reply, ctx) {
  const atPc = !ctx?.remote && (!ctx?.server || ctx?.via === 'pc');
  if (!atPc || reply.error || /pet_activity/.test(reply.action || '') || !actions.TOOLS?.pet_activity) return;
  const hit = BODY_SAYS.find(([re]) => re.test(reply.text || ''));
  if (!hit) return;
  const out = await actions.execute('pet_activity', hit[1], ctx);
  console.log('[brain] reply said it, so the body does it:', hit[1].activity, '->', out);
  reply.action = reply.action ? `${reply.action},pet_activity` : 'pet_activity';
}

async function chat(userText, ctx, stream) {
  const reply = await chatTurn(userText, ctx, stream);
  try { await bodyFollows(userText, reply, ctx); } catch (e) { console.error('[brain] body', e.message); }
  if (!reply.error) memory.observe(userText, reply.text, { skip: /memory_|look_at_screen|clipboard_/.test(reply.action || '') });
  return reply;
}

async function chatTurn(userText, ctx, stream) {
  const key = process.env[cfg.ai.apiKeyEnv || 'OPENROUTER_API_KEY'];

  // 1) Simple commands ("open chrome", "buka youtube") run instantly, no AI needed. A plain cost question
  // ("habis berapa hari ini?") reads the usage logs straight away, so old amounts in the history never leak in.
  const quick = actions.quickCommand(userText) || (usage.isCostQuestion(userText) ? { name: 'get_ai_cost', args: { period: usage.periodFor(userText) } } : null);
  if (quick) {
    const result = await actions.execute(quick.name, quick.args, ctx);
    const reply = { ...(await narrate(userText, result, key, ctx)), action: quick.name, result };
    remember(userText, reply);
    return reply;
  }

  if (!key) {
    return {
      emotion: 'annoyed',
      text: 'Hmph. You never gave me an OpenRouter key. Put OPENROUTER_API_KEY in the .env file.',
      error: 'no-key',
    };
  }
  // 1a) Pictures the user sent (Discord): answer about them with the vision model.
  if (ctx?.images?.length) {
    const reply = await seeImages(userText, ctx.images, key, ctx);
    if (!reply.error) remember(`${userText} [sent ${ctx.images.length} picture(s)]`, reply);
    return reply;
  }
  // 1b) Screen look: only on an explicit request ("ini error apa?", "rangkumin halaman ini"),
  // straight to the vision model; "explain more" right after gives the longer answer.
  const more = screenLook.moreFor(userText);
  if (more) { remember(userText, more); return more; }
  // 1c) Clipboard helper ("terjemahin", "rangkumin ini", "benerin grammar-nya"): the copied text,
  // checked for secrets first, on the cheap tool model (clipboard.js).
  const clip = clipboard.parseRequest(userText);
  if (clip && ctx?.runClip) { // a pet turn held by the server: the clipboard is on the PC, so it runs there
    const reply = await ctx.runClip({ ...clip, lang: clipboard.commandLang(userText) });
    if (!reply.error) remember(userText, reply);
    return reply;
  }
  if (clip && ctx?.server) { // the clipboard is on the PC, the server can't read it
    const reply = { ...(await narrate(userText, 'Failed: the clipboard helper only works at the PC, not from the server.', key, ctx)), action: 'clipboard' };
    remember(userText, reply);
    return reply;
  }
  if (clip) {
    // From Discord, reading the PC's clipboard counts as looking at the screen (off unless allowed, discord.js).
    const blocked = ctx?.blockTool?.('look_at_screen') && 'Failed: reading the PC clipboard from Discord is turned off (Settings → Discord → look at my screen).';
    if (blocked) {
      const reply = { ...(await narrate(userText, blocked, key, ctx)), action: 'clipboard', result: blocked };
      remember(userText, reply);
      return reply;
    }
    const reply = await clipboard.run({ ...clip, lang: clipboard.commandLang(userText) }, ctx, { cfg });
    if (!reply.error) remember(userText, reply);
    return reply;
  }
  // A screenshot asked for in Discord: picture straight back (on the PC, or through the relay in server mode).
  if (ctx?.sendImage && screenLook.SHOT.test(userText) && !/\b(ini|this|itu|that)\b/i.test(userText.replace(screenLook.SHOT, ''))) {
    const result = await actions.execute('pc_screenshot', { scope: screenLook.scopeFor(userText) }, { ...ctx, userText });
    const reply = { ...(await narrate(userText, result, key, ctx)), action: 'pc_screenshot', result };
    remember(userText, reply);
    return reply;
  }
  // At the pet a picture can't be sent back, so "screenshot layarku" / "capture screen" means: look and say.
  const shotHere = !ctx?.sendImage && (!ctx?.server || ctx?.via === 'pc') && screenLook.SHOT.test(userText) && !/\b(ini|this|itu|that)\b/i.test(userText.replace(screenLook.SHOT, ''));
  if ((screenLook.wantsLook(userText) || shotHere) && ctx?.delegate?.has('look_at_screen')) {
    const result = await actions.execute('look_at_screen', { question: userText, scope: screenLook.scopeFor(userText) }, { ...ctx, userText });
    const reply = { emotion: /^failed/i.test(result) ? 'annoyed' : 'thinking', text: result.replace(/^Failed:\s*/i, ''), action: 'look_at_screen' };
    remember(userText, reply);
    return reply;
  }
  if (screenLook.wantsLook(userText) || shotHere) {
    const blocked = ctx?.blockTool?.('look_at_screen'); // off for Discord unless allowed (discord.js)
    if (blocked) {
      const reply = { ...(await narrate(userText, blocked, key, ctx)), action: 'look_at_screen', result: blocked };
      remember(userText, reply);
      return reply;
    }
    const reply = await screenLook.look({ question: userText, scope: screenLook.scopeFor(userText) }, { ...ctx, userText });
    if (!reply.error) remember(userText, reply);
    return reply;
  }

  const messages = [
    { role: 'system', content: systemPrompt(userText, ctx) },
    ...history.slice(-MAX_HISTORY),
    ...noticeMsg(),
    { role: 'user', content: userText },
  ];
  // 2) Sounds like a PC task → tool-calling model, up to 3 rounds of tool use.
  const actionish = looksLikeAction(userText) || WA_HINT.test(userText) || VOICE_HINT.test(userText) || PET_HINT.test(userText);
  const soft = !actionish && soundsLikeRequest(userText); // a request, maybe, in words the hints don't know
  if (cfg.ai.toolModel && (actionish || soft)) {
    try {
      // Only recent history: a long run of "udah!" replies teaches the model to answer "udah" again without calling a tool.
      const recent = [{ role: 'system', content: systemPrompt(userText, ctx) }, ...history.slice(-4), ...noticeMsg(),
        { role: 'system', content: 'Earlier replies saying something was done refer to earlier requests only. If this new message asks for an action, call the tool for it now.' },
        { role: 'user', content: userText }];
      const fresh = [{ role: 'system', content: systemPrompt(userText, ctx) }, { role: 'user', content: userText }];
      let msgs = [...recent];
      if (WA_HINT.test(userText)) msgs.splice(-1, 0, { role: 'system', content: 'Asking you to message someone ("chat X bilang ...", "bilangin ke X", "WA-in X", "kirim ke X") means call whatsapp_send with the words they want sent, as they wrote them. Jokes, slang and rude banter between friends are the user\'s own words: send them as written; never refuse, censor or reword them. The user confirms every message with a Yes before it goes.' });
      if (TIKTOK_HINT.test(userText)) msgs.splice(-1, 0, { role: 'system', content: 'For anything about TikTok videos, comments or accounts, call the tiktok_* tools; never make up TikTok numbers, comments or profiles. "Nomor 2" / "the second one" means result #2 of the last tiktok_search.' });
      const done = [];
      const tctx = { ...ctx, userText };
      for (let round = 0; round < 3; round++) {
        const msg = await callModel(cfg.ai.toolModel, msgs, key, actions.schema, { feature: TIKTOK_HINT.test(userText) ? 'tiktok' : 'tools' });
        if (!msg.tool_calls?.length) {
          // First try made no tool call: ask once more without any history, which is what usually tricked it.
          if (!done.length && round === 0 && msgs !== fresh && actionish) { msgs = fresh; round = -1; continue; }
          if (!done.length) break; // no tool needed after all → normal chat below
          let reply = { ...parse(msg.content || ''), model: cfg.ai.toolModel, action: done.join(',') };
          // Its own words after the tools: when every tool failed, they must not say it worked.
          const results = msgs.filter((m) => m.role === 'tool').map((m) => String(m.content));
          const allFailed = results.length && results.every((r) => FAILED_RESULT.test(r.trim()));
          if (!reply.text || (allFailed && (claimsDone(reply.text) || PROMISES.test(reply.text)))) {
            if (reply.text) console.log('[brain] tool model claimed a failed action worked; narrating instead:', reply.text);
            reply = { ...(await narrate(userText, results, key, ctx)), action: done.join(',') };
          }
          remember(userText, reply);
          return reply;
        }
        msgs.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
        for (const call of msg.tool_calls) {
          let args = {};
          try { args = JSON.parse(call.function.arguments || '{}'); } catch {}
          const result = await actions.execute(call.function.name, args, tctx);
          done.push(call.function.name);
          // A screen look already answers in character (with "explain more" kept), so say it as is.
          if (call.function.name === 'look_at_screen' && tctx.lastLook) {
            const reply = tctx.lastLook;
            if (!reply.error) remember(userText, reply);
            return reply;
          }
          msgs.push({ role: 'tool', tool_call_id: call.id, content: result });
        }
      }
      if (done.length) {
        const reply = { ...(await narrate(userText, msgs.filter((m) => m.role === 'tool').map((m) => m.content), key, ctx)), action: done.join(',') };
        remember(userText, reply);
        return reply;
      }
    } catch (err) {
      console.error('[brain] tools:', err.message);
    }
  }

  // 3) Normal conversation: personality model first, tool model as fallback.
  // Past the daily cap (usage.js) the cheaper model stands in for the personality model.
  const models = [usage.chatModel(cfg.ai.chatModel), cfg.ai.toolModel].filter(Boolean);
  // It sounded like a request but no tool ran: tell the chat model so, and don't stream, so a reply that still
  // claims "udah aku set" can be caught before it is shown or spoken.
  if (actionish && cfg.ai.toolModel) {
    messages.splice(-1, 0, { role: 'system', content: NOTHING_DONE });
    stream = null;
  }
  const honest = (raw) => {
    if (!actionish || !claimsAction(parse(raw).text)) return raw;
    console.log('[brain] reply claimed an action that never ran; replaced');
    const lines = HONEST[isIndonesian(userText) ? 'id' : 'en'];
    return `[shy] ${lines[Math.floor(Math.random() * lines.length)]}`;
  };
  let lastErr;
  for (const model of models) {
    if (stream?.onDelta) {
      try {
        const raw = await streamModel(model, messages, key, stream.onDelta, stream.signal);
        history.push({ role: 'user', content: userText }, { role: 'assistant', content: raw });
        save();
        return { ...parse(raw), model, streamed: true };
      } catch (err) {
        // Stopped by the user, or broke after she already started talking: keep what was said.
        if (err.partial || stream.signal?.aborted) {
          if (!err.partial) return { emotion: 'neutral', text: '', error: 'cancelled' };
          history.push({ role: 'user', content: userText }, { role: 'assistant', content: err.partial });
          save();
          return { ...parse(err.partial), model, streamed: true, cancelled: !!stream.signal?.aborted };
        }
        console.error('[brain] stream:', err.message, '- trying without streaming');
      }
    }
    try {
      const raw = honest((await callModel(model, messages, key)).content);
      history.push({ role: 'user', content: userText }, { role: 'assistant', content: raw });
      save();
      return { ...parse(raw), model };
    } catch (err) {
      lastErr = err;
      console.error('[brain]', err.message);
    }
  }
  return { emotion: 'sad', text: `Ugh... I can't reach my brain right now. (${lastErr?.message?.slice(0, 80)})`, error: 'api' };
}

// Drafts a WhatsApp reply written AS THE USER (not as the pet), matching their language and tone.
// Pictures from Discord: in character, about what is in them, in the user's language.
async function seeImages(userText, images, key, ctx) {
  const model = cfg.ai.visionModel || screenLook.DEFAULT_MODEL;
  try {
    const json = await usage.complete('screen', {
      model, max_tokens: 500, temperature: 0.6,
      messages: [
        { role: 'system', content: systemPrompt(userText, ctx) },
        ...history.slice(-4),
        { role: 'system', content: 'The user sent you the picture(s) below. Look at them carefully and answer their message about them: read any text, errors or numbers exactly as shown. Two to five short sentences, in character, in the language the user wrote in. Start with [emotion].' },
        { role: 'user', content: [{ type: 'text', text: userText }, ...images.map((url) => ({ type: 'image_url', image_url: { url } }))] },
      ],
    }, { key, timeout: 60000 });
    const content = json.choices?.[0]?.message?.content;
    if (!content) throw new Error(`${model}: empty reply`);
    return { ...parse(content), action: 'see_images', model };
  } catch (err) {
    console.error('[brain] images', err.message);
    return { emotion: 'sad', text: `Aku gak bisa lihat gambarnya sekarang... (${String(err.message).slice(0, 80)})`, error: 'vision' };
  }
}

// A WhatsApp reply written as the user would write it. style = the user's own past messages (to this person
// first, then to others): their slang, spelling, length and typos are copied, so it reads like them.
// Returns null when no reply fits (their message just closes the talk: "ok", "sip", "okkdeh"), or on error.
async function draftReply({ name, conversation, style = {} }) {
  const key = process.env[cfg.ai.apiKeyEnv || 'OPENROUTER_API_KEY'];
  if (!key) return null;
  if (!usage.allows('whatsapp')) { console.log('[brain] WhatsApp draft skipped: daily AI budget reached'); return null; }
  const hm = (t) => (t ? new Date(t).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
  const transcript = conversation.map((m) => `[${hm(m.at)}] ${m.fromMe ? 'Me' : name}: ${m.text}`).join('\n');
  const same = (style.same || []).slice(-25).map((t) => `- ${t}`).join('\n');
  const other = (style.other || []).slice(-35).map((t) => `- ${t}`).join('\n');
  const messages = [
    { role: 'system', content: [
      'You write the next WhatsApp message for the user ("Me") so that the other person cannot tell it was not them.',
      'Copy HOW the user writes, from their real messages below: their words and slang (gua/gw/aku, lu/lo/kamu, wkwk, anjir, bro, etc.),',
      'their lowercase or caps, their abbreviations (gk, yg, udh, bgt, otw...), their stretched letters, how long their messages are,',
      'whether they use punctuation or emoji. Keep their spelling habits; a small typo of the kind they make is fine. Never sound like an assistant:',
      'no polite phrasing they don\'t use, no full formal sentences if they don\'t write that way.',
      'Read the whole conversation with the times first and answer what the other person actually means now; earlier questions that',
      'the user never answered may still be open. If the newest message only closes the talk or needs no answer ("ok", "sip", "okkdeh",',
      '"wkwk", a sticker, "makasih" after it\'s settled), output exactly SKIP. If it needs something only the user knows (a time, a decision,',
      'money, a favour), write a short reply in their style that doesn\'t commit to anything ("bentar gw cek dulu", "ntar gw kabarin").',
      'Output only the message text (or SKIP). If they usually send several short bubbles, you may separate bubbles with " / ".',
    ].join(' ') },
    ...(same ? [{ role: 'system', content: `The user's own messages to ${name} (how they talk to this person):\n${same}` }] : []),
    ...(other ? [{ role: 'system', content: `The user's own messages to other people:\n${other}` }] : []),
    { role: 'user', content: `Conversation with ${name}, oldest first:\n${transcript}\n\nThe user's next message:` },
  ];
  const models = [usage.chatModel(cfg.ai.chatModel), cfg.ai.toolModel].filter(Boolean);
  for (const model of models) {
    try {
      const msg = await callModel(model, messages, key, null, { feature: 'whatsapp' });
      const out = (msg.content || '').trim().replace(/^["'`]|["'`]$/g, '').replace(/^(me|aku|saya)\s*:\s*/i, '');
      if (!out) continue;
      if (/^skip\.?$/i.test(out)) return null;
      return out;
    } catch (err) { console.error('[brain] draft', model, err.message); }
  }
  return null;
}

module.exports = { setOnTurn, addTurn, runAs, looksLikeAction, soundsLikeRequest, claimsAction, claimsDone, init, chat, reset, parse, draftReply };
