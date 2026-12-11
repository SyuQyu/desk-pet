// Screen look: on explicit request only ("Hana, ini error apa?", "what am I looking at?",
// "rangkumin halaman ini"), capture the window the user is in (or the whole display), send it with
// the question to a vision model on OpenRouter, and answer in character.
// Privacy: never automatic, refused when a sensitive window (bank, password manager, incognito…)
// is the target or overlaps the capture, the pet's own window is excluded from the capture,
// and the image only ever lives in memory: it is never written to disk.
const { desktopCapturer, screen, BrowserWindow } = require('electron');
const win32 = require('./win32');
const { isIgnored } = require('./habits');

const EMOTIONS = ['happy', 'annoyed', 'shy', 'sad', 'surprised', 'thinking', 'neutral'];
const DEFAULT_MODEL = 'google/gemini-2.5-flash-lite';
const MAX_EDGE = 1280;
const OWN = /^(electron|desk-pet)$/i;

let getCfg = () => ({});
let lastOther = null; // last window the user was in that isn't the pet: { hwnd, at }
let lastMore = null;  // the longer answer from the last look, for "explain more": { text, at }
let pollTimer = null;

// ---------- when to look ----------
// Only phrases that clearly ask her to look at something on screen. Normal chat never triggers it.
const LOOK = [
  /\b(look|see|check|read|lihat|liat|lihatin|liatin|cek|baca|bacain)\b.{0,30}\b(screen|layar\w*|monitor|window|jendela|page|halaman|tab|error|eror)\b/i,
  /\b(look|see|check|read|lihat|liat|lihatin|liatin|cek|baca|bacain)\b\s+(at\s+)?(this|ini)\s*[?.!]*$/i,
  /\bwhat('?s| is| am i)\b.{0,25}\b(on (my|the) (screen|monitor)|looking at|this (error|page|window|tab))\b/i,
  /\b(error|eror)\s+(apa|apaan|ini|itu)\b|\b(ini|itu)\s+(error|eror)\b|\bwhat('?s| is| does)\b.{0,10}\b(this|the) error\b/i,
  /\b(rangkum\w*|ringkas\w*|summari[sz]e|tl;?dr|jelasin|jelaskan|explain|terjemahin|terjemahkan|translate)\b.{0,25}\b(halaman|page|tab|layar\w*|screen|window|artikel|article|website|web)\b/i,
  /\b(apa|ada apa)\b.{0,12}\bdi (layar|screen|monitor)\w*/i,
];
const WHOLE = /\b(whole|entire|full|all of (my|the)|seluruh|semua|satu)\s*(the\s+)?(screen|layar\w*|monitor|desktop)\b|\b(layar|screen)\s+(penuh|full)\b|\bon my (screen|monitor)\b|\bdi layar(ku| aku)?\b/i;
const MORE = /^\W*(hana|ren)?\W*(explain more|more|tell me more|more detail\w*|go on|jelasin lagi|jelasin dong|jelasin lebih\w*|jelaskan lebih\w*|lebih (detail|lengkap|jelas)\w*|detailnya( dong)?|lanjut(in)?)\W*$/i;

// Looser check for the tool path: the request must at least talk about the screen or what's on it.
const MENTIONS = /\b(screen|layar\w*|monitor|window|jendela|page|halaman|tab|error|eror|look|see|lihat|liat|baca|bacain|read|rangkum\w*|ringkas\w*|summari[sz]e|artikel|article)\b/i;
const wantsLook = (text) => LOOK.some((r) => r.test(String(text || '')));
const scopeFor = (text) => (WHOLE.test(String(text || '')) ? 'screen' : 'window');

// "explain more" right after a look (within 10 minutes) gets the longer answer.
function moreFor(text) {
  if (!lastMore || Date.now() - lastMore.at > 10 * 60000 || !MORE.test(String(text || '').trim())) return null;
  const t = lastMore.text; lastMore = null;
  return { emotion: 'thinking', text: t, action: 'look_at_screen' };
}

// ---------- which window ----------
// When she's asked, her own chat box usually has the focus, so remember the window before that.
async function remember() {
  const f = await win32.foreground();
  if (f.ok && f.hwnd && !OWN.test(f.proc || '') && !f.minimized && f.w > 0) lastOther = { hwnd: f.hwnd, at: Date.now() };
}

function init(cfgFn) {
  getCfg = cfgFn;
  clearInterval(pollTimer);
  if (process.platform !== 'win32') return;
  remember().catch(() => {});
  pollTimer = setInterval(() => remember().catch(() => {}), 3000);
}

// Same list and matcher habits.js uses (config.learning.ignoreWindowsMatching).
function sensitiveTerms() {
  const list = getCfg().learning?.ignoreWindowsMatching;
  return Array.isArray(list) ? list : [];
}
const sensitive = (w, terms) => isIgnored(w.proc, w.title, terms);
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

async function target(scope) {
  let f = await win32.foreground();
  if (!f.ok) return { error: 'I can\'t tell which window you\'re in.' };
  if (OWN.test(f.proc || '') || f.minimized || !f.w) {
    if (!lastOther) return scope === 'screen' ? { window: null } : { error: 'Which window? Click on it first, then ask me again.' };
    f = await win32.windowInfo(lastOther.hwnd);
    if (!f.ok || f.minimized) return scope === 'screen' ? { window: null } : { error: 'That window is gone. Click the one you mean and ask again.' };
  }
  return { window: f };
}

// ---------- capture ----------
async function capture(scope, w) {
  // Display: the one the window is on, else the one the pet is on.
  const pet = BrowserWindow.getAllWindows().find((b) => !b.isDestroyed() && b.isVisible());
  const dipHint = w ? screen.screenToDipRect(null, { x: w.x, y: w.y, width: w.w, height: w.h }) : pet?.getBounds() || screen.getPrimaryDisplay().bounds;
  const d = screen.getDisplayMatching(dipHint);
  const phys = screen.dipToScreenRect(null, d.bounds); // physical pixels, same space as win32 rects

  // Hide our own windows from the capture (WDA_EXCLUDEFROMCAPTURE), not from the user.
  const own = BrowserWindow.getAllWindows().filter((b) => !b.isDestroyed());
  own.forEach((b) => b.setContentProtection(true));
  let src;
  try {
    await new Promise((r) => setTimeout(r, 120)); // let DWM apply it
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: phys.width, height: phys.height } });
    src = sources.find((s) => String(s.display_id) === String(d.id)) || (sources.length === 1 ? sources[0] : null);
  } finally {
    own.forEach((b) => { if (!b.isDestroyed()) b.setContentProtection(false); });
  }
  if (!src || src.thumbnail.isEmpty()) throw new Error('screen capture returned nothing');

  let img = src.thumbnail;
  let rect = { x: phys.x, y: phys.y, w: phys.width, h: phys.height };
  if (scope === 'window' && w) {
    const k = img.getSize().width / phys.width;
    const x0 = Math.max(w.x, phys.x), y0 = Math.max(w.y, phys.y);
    const x1 = Math.min(w.x + w.w, phys.x + phys.width), y1 = Math.min(w.y + w.h, phys.y + phys.height);
    if (x1 - x0 < 20 || y1 - y0 < 20) throw new Error('window is off screen');
    rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    img = img.crop({ x: Math.round((x0 - phys.x) * k), y: Math.round((y0 - phys.y) * k), width: Math.round((x1 - x0) * k), height: Math.round((y1 - y0) * k) });
  }
  const { width, height } = img.getSize();
  if (Math.max(width, height) > MAX_EDGE) {
    img = width >= height ? img.resize({ width: MAX_EDGE, quality: 'good' }) : img.resize({ height: MAX_EDGE, quality: 'good' });
  }
  return { jpeg: img.toJPEG(72), rect, size: img.getSize() };
}

// ---------- vision model ----------
function prompt(cfg, scope, w) {
  const where = scope === 'window' && w ? `the window "${(w.title || '').slice(0, 120)}" (${w.proc || 'app'})` : 'their whole screen';
  return [
    `You are ${cfg.name || 'Hana'}, a small 3D desktop companion. Personality: ${cfg.personality || 'cheerful tsundere'}`,
    `The user asked you to look at their screen. The image is a screenshot of ${where}.`,
    'Answer their question about it accurately. Read on-screen text exactly (error messages, codes, file names).',
    'If you cannot read something, say so; never invent details. Reply in the language the user used',
    '(casual Indonesian "aku/kamu" if they wrote Indonesian). No markdown, no emoji spam.',
    'Output exactly two parts separated by a line containing only ---',
    `Part 1: one emotion tag from ${EMOTIONS.map((e) => `[${e}]`).join(' ')}, then a short in-character answer,`,
    '1-2 sentences, for a small speech bubble.',
    'Part 2: a longer, more useful explanation in plain text (up to 8 sentences): what it means, why it happens,',
    'and how to fix it, or a fuller summary of the page.',
  ].join('\n');
}

function parseAnswer(raw) {
  const [shortPart, ...rest] = String(raw || '').split(/\n\s*-{3,}\s*\n/);
  const s = shortPart.trim();
  const m = s.match(/^\[(\w+)\]\s*/);
  const emotion = m && EMOTIONS.includes(m[1].toLowerCase()) ? m[1].toLowerCase() : 'thinking';
  const text = (m ? s.slice(m[0].length) : s).replace(/\[(\w+)\]/g, '').replace(/[*_#`]/g, '').trim();
  const more = rest.join('\n').replace(/\[(\w+)\]/g, '').replace(/[*_#`]/g, '').trim();
  return { emotion, text, more };
}

async function ask(model, key, system, question, jpeg) {
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Desk Pet' },
    body: JSON.stringify({
      model, max_tokens: 700, temperature: 0.4,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: [
          { type: 'text', text: question },
          { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` } },
        ] },
      ],
    }),
    signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`${model}: HTTP ${res.status} ${(await res.text()).slice(0, 160)}`);
  const json = await res.json();
  const content = json.choices?.[0]?.message?.content;
  if (!content) throw new Error(`${model}: empty reply`);
  return content;
}

const refuse = (text) => ({ emotion: 'annoyed', text, action: 'look_at_screen', refused: true });

// ctx.status(text) shows "looking…" in the bubble. ctx.userText must be the user's own request.
async function look({ question, scope } = {}, ctx = {}) {
  const cfg = getCfg();
  const q = String(question || ctx.userText || 'What is on my screen?').slice(0, 500);
  if (ctx.userText !== undefined && !wantsLook(ctx.userText) && !MENTIONS.test(String(ctx.userText))) {
    return refuse('I only look at your screen when you ask me to, baka.');
  }
  const key = process.env[cfg.ai?.apiKeyEnv || 'OPENROUTER_API_KEY'];
  if (!key) return refuse('I need an OpenRouter key to see anything.');
  scope = scope === 'screen' ? 'screen' : 'window';

  const t = await target(scope);
  if (t.error) return refuse(t.error);
  const w = t.window;
  const terms = sensitiveTerms();
  // The target itself, and any visible window that would end up in the picture.
  if (w && sensitive(w, terms)) return refuse('N-no! That window looks private. I\'m not looking at that one.');
  const list = await win32.visibleWindows();
  const area = scope === 'window' && w ? { x: w.x, y: w.y, w: w.w, h: w.h } : null;
  for (const v of list.ok ? list.windows || [] : []) {
    if (!sensitive(v, terms) || OWN.test(v.proc || '')) continue;
    if (!area || overlaps(area, v)) return refuse(`Hmph. Something private is open ("${String(v.title || v.proc).slice(0, 40)}"). Minimize it and ask again.`);
  }

  ctx.status?.('Looking…');
  let shot;
  try { shot = await capture(scope, w); }
  catch (err) { console.error('[screen] capture', err.message); return { emotion: 'sad', text: 'Ugh, I couldn\'t capture the screen.', error: 'capture' }; }
  console.log('[screen]', scope, w ? `${w.proc} "${(w.title || '').slice(0, 60)}"` : 'display', `${shot.size.width}x${shot.size.height}`, `${Math.round(shot.jpeg.length / 1024)} KB`);

  ctx.status?.('Hmm…');
  const models = [cfg.ai?.visionModel || DEFAULT_MODEL, DEFAULT_MODEL].filter((m, i, a) => a.indexOf(m) === i);
  let lastErr;
  for (const model of models) {
    try {
      const r = parseAnswer(await ask(model, key, prompt(cfg, scope, w), q, shot.jpeg));
      shot = null; // drop the image
      if (!r.text) throw new Error(`${model}: no answer`);
      lastMore = r.more ? { text: r.more, at: Date.now() } : null;
      return { emotion: r.emotion, text: r.text, more: r.more || undefined, model, action: 'look_at_screen' };
    } catch (err) { lastErr = err; console.error('[screen]', err.message); }
  }
  shot = null;
  return { emotion: 'sad', text: `I can't see clearly right now... (${String(lastErr?.message).slice(0, 80)})`, error: 'api' };
}

module.exports = { init, look, wantsLook, scopeFor, moreFor, remember, DEFAULT_MODEL };
