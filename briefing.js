// Morning briefing — the first time the user is active each day (after a set hour), the pet greets them
// and sums up the day in 2-4 spoken sentences. Facts come from pluggable sections; each one is optional
// and skipped quietly when it has nothing (no city, WhatsApp off, no timers...). Other modules add their
// own with registerSection(name, fn) — e.g. a later google.js fills 'calendar' — without editing this file.
// Network calls (weather, OpenRouter) run here in the main process; the renderer's CSP blocks them.
const fs = require('fs');
const path = require('path');

let getConfig = () => ({}), dataDir = null, stateFile = null, brain = null, wa = null;

// ---------- settings ----------
// config.briefing = { enabled, time: 'HH:MM', city, language: 'auto' | 'en' | 'id' }
function settings() {
  const c = getConfig() || {};
  return { enabled: true, time: '05:00', city: '', language: 'auto', ...(c.briefing || {}) };
}
const today = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function readState() { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return {}; } }
function writeState(s) { fs.mkdirSync(dataDir, { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(s, null, 1)); }

// ---------- reminders: set_timer records its timers here so the briefing can mention today's ----------
const reminders = []; // { at: ms, message }
function noteReminder(at, message) {
  reminders.push({ at, message: String(message || '') });
  const now = Date.now();
  for (let i = reminders.length - 1; i >= 0; i--) if (reminders[i].at < now) reminders.splice(i, 1);
}

// ---------- language ----------
const ID_WORDS = /\b(aku|kamu|apa|dong|nggak|gak|enggak|udah|sudah|lagi|buka|tolong|hari|ini|yang|gimana|kok|sih|nih|aja|banget|bisa|mau)\b/gi;
function pickLanguage() {
  const want = settings().language;
  if (want === 'en' || want === 'id') return want;
  // auto: whatever the user has been writing to the pet lately, else the system language.
  try {
    const c = getConfig();
    const hist = JSON.parse(fs.readFileSync(path.join(dataDir, `history-${c.characterKey || c.character || 'default'}.json`), 'utf8'));
    const said = hist.filter((m) => m.role === 'user').slice(-6).map((m) => m.content).join(' ');
    if (said.trim()) return (said.match(ID_WORDS) || []).length >= 2 ? 'id' : 'en';
  } catch {}
  try { return /^id/i.test(require('electron').app.getLocale()) ? 'id' : 'en'; } catch { return 'en'; }
}

// ---------- sections ----------
// Each section: async (ctx) => fact | null. ctx = { lang, settings, now }. Order = insertion order.
// A fact is a plain English string (the AI rewords it), or { text, en, id } where en/id are ready-made
// lines for the no-AI template.
const sections = new Map();
function registerSection(name, fn) { sections.set(name, fn); }

registerSection('datetime', async ({ lang, now }) => {
  const loc = lang === 'id' ? 'id-ID' : 'en-US';
  const h = now.getHours();
  const part = h < 11 ? 'morning' : h < 15 ? 'midday' : h < 18 ? 'afternoon' : 'evening';
  return `It is ${now.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' })}, ` +
    `${now.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' })} (${part}).`;
});

// Open-Meteo: free, no key. Geocoding is cached per city name for the session.
const WMO = {
  0: ['clear sky', 'cerah'], 1: ['mostly clear', 'cerah berawan'], 2: ['partly cloudy', 'berawan sebagian'], 3: ['overcast', 'mendung'],
  45: ['fog', 'berkabut'], 48: ['fog', 'berkabut'], 51: ['light drizzle', 'gerimis ringan'], 53: ['drizzle', 'gerimis'], 55: ['heavy drizzle', 'gerimis lebat'],
  61: ['light rain', 'hujan ringan'], 63: ['rain', 'hujan'], 65: ['heavy rain', 'hujan lebat'], 66: ['freezing rain', 'hujan es'], 67: ['freezing rain', 'hujan es'],
  71: ['light snow', 'salju ringan'], 73: ['snow', 'salju'], 75: ['heavy snow', 'salju lebat'], 77: ['snow grains', 'butiran salju'],
  80: ['rain showers', 'hujan lokal'], 81: ['rain showers', 'hujan lokal'], 82: ['violent rain showers', 'hujan deras'],
  85: ['snow showers', 'hujan salju'], 86: ['snow showers', 'hujan salju'], 95: ['thunderstorm', 'badai petir'], 96: ['thunderstorm with hail', 'badai petir'], 99: ['thunderstorm with hail', 'badai petir'],
};
const geoCache = new Map();
// One retry: right after the PC wakes or the pet loads, the first request is sometimes slow.
async function getJson(url) {
  for (let i = 0; ; i++) {
    try { return await fetch(url, { signal: AbortSignal.timeout(12000) }).then((r) => r.json()); }
    catch (err) { if (i >= 1) throw err; }
  }
}
async function weather(city, lang) {
  const key = city.trim().toLowerCase();
  let place = geoCache.get(key);
  if (!place) {
    const g = await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city.trim())}&count=1&format=json`);
    const p = g.results?.[0];
    if (!p) return null;
    place = { name: p.name, lat: p.latitude, lon: p.longitude };
    geoCache.set(key, place);
  }
  const q = `latitude=${place.lat}&longitude=${place.lon}&current=temperature_2m,weather_code` +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1';
  const w = await getJson(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!w.current) return null;
  const i = lang === 'id' ? 1 : 0;
  const desc = (c) => (WMO[c] || ['unknown', 'tidak diketahui'])[i];
  const d = w.daily || {};
  return {
    place: place.name, now: Math.round(w.current.temperature_2m), nowDesc: desc(w.current.weather_code),
    max: Math.round(d.temperature_2m_max?.[0]), min: Math.round(d.temperature_2m_min?.[0]),
    dayDesc: desc(d.weather_code?.[0]), rain: d.precipitation_probability_max?.[0],
  };
}
registerSection('weather', async ({ lang, settings: s }) => {
  if (!s.city?.trim()) return null;
  const w = await weather(s.city, lang);
  if (!w) return null;
  const rain = Number.isFinite(w.rain) ? w.rain : null;
  return {
    text: `Weather in ${w.place}: now ${w.now}°C, ${w.nowDesc}; today ${w.min}-${w.max}°C, ${w.dayDesc}${rain !== null ? `, ${rain}% chance of rain` : ''}.`,
    en: `${w.place} is ${w.now}°C and ${w.nowDesc} right now, ${w.min} to ${w.max} today${rain >= 50 ? `, ${rain}% chance of rain, so take an umbrella` : ''}.`,
    id: `${w.place} sekarang ${w.now}°C, ${w.nowDesc}, hari ini ${w.min} sampai ${w.max} derajat${rain >= 50 ? `, ${rain}% bakal hujan, bawa payung` : ''}.`,
  };
});

// Filled by another module (e.g. google.js) through registerSection('calendar', fn).
registerSection('calendar', async () => null);

registerSection('reminders', async ({ now }) => {
  const end = new Date(now); end.setHours(23, 59, 59, 999);
  const list = reminders.filter((r) => r.at > now.getTime() && r.at <= end.getTime()).sort((a, b) => a.at - b.at);
  if (!list.length) return null;
  const items = list.map((r) => `${new Date(r.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })} ${r.message}`).join('; ');
  return { text: `Reminders set for today: ${items}.`, en: `Reminders today: ${items}.`, id: `Pengingat hari ini: ${items}.` };
});

registerSection('whatsapp', async () => {
  if (!wa || wa.getState().status !== 'ready') return null;
  const list = await wa.unread(8);
  if (!list.length) return { text: 'No unread WhatsApp messages.', en: 'No new WhatsApp.', id: 'Nggak ada WA baru.' };
  const total = list.reduce((n, c) => n + (c.unread || 0), 0);
  const who = list.slice(0, 4).map((c) => c.name + (c.isGroup ? ' (group)' : '')).join(', ');
  const more = list.length > 4;
  return {
    text: `${total} unread WhatsApp message${total === 1 ? '' : 's'} from ${who}${more ? ' and others' : ''}.`,
    en: `${total} unread WhatsApp from ${who}${more ? ' and others' : ''}.`,
    id: `Ada ${total} WA belum dibaca dari ${who}${more ? ' dan lainnya' : ''}.`,
  };
});

async function gather(lang) {
  const ctx = { lang, settings: settings(), now: new Date() };
  const out = await Promise.all([...sections].map(async ([name, fn]) => {
    try {
      const f = await Promise.race([fn(ctx), new Promise((r) => setTimeout(() => r(null), 30000))]);
      if (!f) return null;
      return typeof f === 'string' ? { name, text: f } : { name, ...f, text: f.text || f.en };
    }
    catch (err) { console.error('[briefing]', name, err.message); return null; }
  }));
  return out.filter(Boolean);
}

// ---------- wording ----------
function template(facts, lang) {
  const c = getConfig();
  const name = c.name || 'Hana';
  const f = Object.fromEntries(facts.map((x) => [x.name, x[lang] || x.text]));
  const h = new Date().getHours();
  const lines = [];
  if (lang === 'id') {
    lines.push(h < 11 ? 'Pagi! Hmph, akhirnya bangun juga.' : h < 18 ? 'Hai, akhirnya muncul juga.' : 'Malam... baru nongol jam segini?');
  } else {
    lines.push(h < 11 ? 'Morning! Hmph, finally awake.' : h < 18 ? 'Oh, there you are.' : 'Evening... you took your time.');
  }
  for (const k of ['weather', 'calendar', 'reminders', 'whatsapp']) if (f[k]) lines.push(f[k]);
  for (const [k, v] of Object.entries(f)) if (!['datetime', 'weather', 'calendar', 'reminders', 'whatsapp'].includes(k)) lines.push(v);
  lines.push(lang === 'id' ? `Udah, itu aja dari ${name}. B-bukan berarti aku peduli ya.` : `That's all from ${name}. N-not that I care or anything.`);
  return { emotion: 'happy', text: lines.join(' ') };
}

async function compose(facts, lang) {
  const c = getConfig();
  const key = process.env[c.ai?.apiKeyEnv || 'OPENROUTER_API_KEY'];
  if (!key) return template(facts, lang);
  const sys = [
    `You are ${c.name}, a small 3D desktop companion. Personality: ${c.personality}`,
    `Give the user their daily briefing in ${lang === 'id' ? 'casual Indonesian (aku/kamu)' : 'casual English'}:`,
    'greet them for the time of day, then the facts below, in 2-4 short spoken sentences total, in character.',
    'Use only these facts; do not invent events, messages or weather. Round numbers, no lists, no markdown, no emoji.',
    'Start with exactly one emotion tag: [happy] [annoyed] [shy] [surprised] [neutral].',
  ].join(' ');
  const user = `Facts:\n${facts.map((x) => `- ${x.text}`).join('\n')}`;
  for (const model of [c.ai?.chatModel, c.ai?.toolModel].filter(Boolean)) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Desk Pet' },
        body: JSON.stringify({ model, max_tokens: 260, temperature: 0.8, messages: [{ role: 'system', content: sys }, { role: 'user', content: user }] }),
        signal: AbortSignal.timeout(30000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = (await res.json()).choices?.[0]?.message?.content;
      if (raw?.trim()) return { ...brain.parse(raw), model };
    } catch (err) { console.error('[briefing]', model, err.message); }
  }
  return template(facts, lang);
}

// Gathers the facts and words them. Returns { emotion, text, lang, facts }.
async function run() {
  const t0 = Date.now();
  const lang = pickLanguage();
  const facts = await gather(lang);
  const t1 = Date.now();
  const reply = await compose(facts, lang);
  console.log('[briefing]', lang, JSON.stringify(facts.map((f) => f.name)), reply.model || 'template', `${t1 - t0}+${Date.now() - t1} ms`);
  return { ...reply, lang, facts };
}

// "Hana, briefing dong", "what's my day?", "brief me", "rangkuman hari ini", "hari ini ada apa aja?"
const ASK = /\b(briefing|brief me|morning brief|what'?s my day|how'?s my day( look(ing)?)?|what'?s (on )?(for )?today|my day today|rangkuman hari ini|ringkasan hari ini|agenda hari ini|hari ini ada apa)\b/i;
const isRequest = (text) => ASK.test(String(text || ''));

// ---------- daily trigger ----------
// Every few seconds: enabled, past the set hour, not briefed today, and the user is at the PC right now
// (input within the last few seconds) → brief once and remember the date.
let timer = null, running = false;
function due(now = new Date()) {
  const s = settings();
  if (!s.enabled) return false;
  const [hh, mm] = String(s.time || '05:00').split(':').map(Number);
  if (now.getHours() * 60 + now.getMinutes() < (hh || 0) * 60 + (mm || 0)) return false;
  return readState().lastDate !== today(now);
}
function startScheduler({ idleSeconds, deliver, everyMs = 5000 }) {
  clearInterval(timer);
  timer = setInterval(async () => {
    if (running || !due() || idleSeconds() > 5) return;
    running = true;
    writeState({ ...readState(), lastDate: today() }); // before the slow part: never twice a day
    try { deliver(await run()); } catch (err) { console.error('[briefing]', err.message); }
    finally { running = false; }
  }, everyMs);
}
function stopScheduler() { clearInterval(timer); timer = null; }

// opts = { getConfig: () => active character config, userDir, brain, whatsapp }
function init(opts) {
  getConfig = opts.getConfig;
  dataDir = path.join(opts.userDir, 'data');
  stateFile = path.join(dataDir, 'briefing.json');
  brain = opts.brain; wa = opts.whatsapp || null;
}

module.exports = { init, registerSection, noteReminder, run, isRequest, startScheduler, stopScheduler, due, weather, settings };
