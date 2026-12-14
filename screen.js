// Screen look: on explicit request only ("Hana, ini error apa?", "what am I looking at?",
// "rangkumin halaman ini"), capture the window the user is in (or the whole display), send it with
// the question to a vision model on OpenRouter, and answer in character.
// Privacy: never automatic, refused when a sensitive window (bank, password manager, incognito,
// a .env / credentials / key file…) is the target or overlaps the capture, the pet's own window is
// excluded from the capture, on-device OCR blacks out API keys and tokens before anything is sent
// (secretguard.js), and the image only ever lives in memory: it is never written to disk.
const { desktopCapturer, screen, BrowserWindow } = require('electron');
const win32 = require('./win32');
const { isIgnored } = require('./habits');
const guard = require('./secretguard');
const usage = require('./usage');
const { sleep } = require('./util');

const EMOTIONS = ['happy', 'annoyed', 'shy', 'sad', 'surprised', 'thinking', 'neutral'];
const DEFAULT_MODEL = 'google/gemini-2.5-flash-lite';
const MAX_EDGE = 1280;
const OCR_EDGE = 2560; // OCR reads the full-resolution capture (small text survives), capped for speed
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
  // A bare "ini apa?" / "what's this?" (maybe with her name and nothing else) points at the screen.
  /^\W*(\w+\W+)?((ini|itu)\s+(apa|apaan)|(apa|apaan)\s+(ini|itu)|what('?s| is)\s+(this|that))\s*(sih|ya|dong|hana|ren)?\W*$/i,
];
// Whole display only when the request says so in words ("seluruh layar", "my whole screen"); anything
// else, including "apa di layarku?", is the one window the user is in.
const WHOLE = /\b(whole|entire|full|all of (my|the)|seluruh|semua|satu)\s*(the\s+)?(screen|layar\w*|monitor|desktop)\b|\b(layar|screen)\s+(penuh|full)\b/i;
const MORE = /^\W*(hana|ren)?\W*(explain more|more|tell me more|more detail\w*|go on|jelasin lagi|jelasin dong|jelasin lebih\w*|jelaskan lebih\w*|lebih (detail|lengkap|jelas)\w*|detailnya( dong)?|lanjut(in)?)\W*$/i;

// Looser check for the tool path: the request must at least talk about the screen or what's on it.
const MENTIONS = /\b(screenshot|capture|screen|layar\w*|monitor|window|jendela|page|halaman|tab|error|eror|look|see|lihat|liat|baca|bacain|read|rangkum\w*|ringkas\w*|summari[sz]e|artikel|article)\b/i;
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

function init(cfgFn, userDir) {
  getCfg = cfgFn;
  guard.setDir(userDir);
  clearInterval(pollTimer);
  if (process.platform !== 'win32') return;
  remember().catch(() => {});
  setTimeout(() => win32.ocrWarmup().catch(() => {}), 20000); // so the first look isn't slower
  pollTimer = setInterval(() => remember().catch(() => {}), 3000);
}

// Same list and matcher habits.js uses (config.learning.ignoreWindowsMatching).
function sensitiveTerms() {
  const list = getCfg().learning?.ignoreWindowsMatching;
  return Array.isArray(list) ? list : [];
}
// Returns why a window is private (user list, or built-in secrets: .env, credentials, key files,
// password managers…), or null.
const sensitive = (w, terms) => guard.windowLooksSecret(w.proc, w.title) || (isIgnored(w.proc, w.title, terms) ? 'private' : null);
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
    await sleep(120); // let DWM apply it
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: phys.width, height: phys.height } });
    src = sources.find((s) => String(s.display_id) === String(d.id)) || (sources.length === 1 ? sources[0] : null);
  } finally {
    own.forEach((b) => { if (!b.isDestroyed()) b.setContentProtection(false); });
  }
  if (!src || src.thumbnail.isEmpty()) throw new Error('screen capture returned nothing');

  let img = src.thumbnail;
  let rect = { x: phys.x, y: phys.y, w: phys.width, h: phys.height };
  if (scope === 'window' && w) {
    // Visible frame only, without the invisible borders (no strips of the windows behind). Used only when it
    // sits inside the window rect, i.e. both are in the same (physical pixel) space.
    const f = w.frame;
    if (f && f.w > 20 && f.h > 20 && f.x >= w.x && f.y >= w.y && f.x + f.w <= w.x + w.w && f.y + f.h <= w.y + w.h && w.w - f.w < 60) w = { ...w, ...f };
    const k = img.getSize().width / phys.width;
    const x0 = Math.max(w.x, phys.x), y0 = Math.max(w.y, phys.y);
    const x1 = Math.min(w.x + w.w, phys.x + phys.width), y1 = Math.min(w.y + w.h, phys.y + phys.height);
    if (x1 - x0 < 20 || y1 - y0 < 20) throw new Error('window is off screen');
    rect = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    img = img.crop({ x: Math.round((x0 - phys.x) * k), y: Math.round((y0 - phys.y) * k), width: Math.round((x1 - x0) * k), height: Math.round((y1 - y0) * k) });
  }
  return { img, rect };
}

const fit = (img, edge) => {
  const { width, height } = img.getSize();
  if (Math.max(width, height) <= edge) return img;
  return width >= height ? img.resize({ width: edge, quality: 'good' }) : img.resize({ height: edge, quality: 'good' });
};

// On-device OCR of the capture, then black out anything that looks like a key or token.
// Returns { img } (maybe redacted), or { refuse: reason } for a secrets file, or { error } if OCR failed.
async function guardImage(img) {
  const t0 = Date.now();
  const forOcr = fit(img, OCR_EDGE);
  const r = await win32.ocr(forOcr.toJPEG(90));
  const ms = Date.now() - t0;
  if (!r.ok) return { error: r.error || 'ocr failed', ms };
  const k = img.getSize().width / forOcr.getSize().width;
  const s = guard.scan(r.lines, forOcr.getSize().width);
  const rects = s.hits.map((h) => ({ x: h.rect.x * k, y: h.rect.y * k, w: h.rect.w * k, h: h.rect.h * k }));
  return { img: guard.redact(img, rects), kinds: s.hits.map((h) => h.kind), refuse: s.refuse, ms };
}
const kindsText = (kinds) => [...new Set(kinds)].join(', ');

// ---------- vision model ----------
function prompt(cfg, scope, w) {
  const where = scope === 'window' && w ? `the window "${(w.title || '').slice(0, 120)}" (${w.proc || 'app'})` : 'their whole screen';
  return [
    `You are ${cfg.name || 'Hana'}, a small 3D desktop companion. Personality: ${cfg.personality || 'cheerful tsundere'}`,
    `The user asked you to look at their screen. The image is a screenshot of ${where}.`,
    'Solid black bars are secrets (API keys, tokens) blacked out on purpose before you saw it: ignore them, never guess what was there.',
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
  const json = await usage.complete('screen', {
    model, max_tokens: 700, temperature: 0.4,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: [
        { type: 'text', text: question },
        { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${jpeg.toString('base64')}` } },
      ] },
    ],
  }, { key, timeout: 60000 });
  const content = json.choices?.[0]?.message?.content;
  if (!content) throw new Error(`${model}: empty reply`);
  return content;
}

const refuse = (text) => ({ emotion: 'annoyed', text, action: 'look_at_screen', refused: true });

// A screenshot request ("ss layarku dong", "screenshot my screen", "kirim screenshot").
const SHOT = /\b(screenshot|screen ?shot|ss|tangkap layar|capture)\b/i;

// ctx.status(text) shows "looking…" in the bubble. ctx.userText must be the user's own request.
async function look({ question, scope } = {}, ctx = {}) {
  const cfg = getCfg();
  const q = String(question || ctx.userText || 'What is on my screen?').slice(0, 500);
  if (ctx.userText !== undefined && !wantsLook(ctx.userText) && !MENTIONS.test(String(ctx.userText)) && !SHOT.test(String(ctx.userText))) {
    return refuse('I only look at your screen when you ask me to, baka.');
  }
  const p = await prepare(scope, ctx, 'look');
  if (p.reply) return p.reply;
  let shot = p.shot;
  const { w, redacted, key } = p;
  scope = p.scope;
  ctx.status?.('Hmm…');
  const models = [cfg.ai?.visionModel || DEFAULT_MODEL, DEFAULT_MODEL].filter((m, i, a) => a.indexOf(m) === i);
  let lastErr;
  for (const model of models) {
    try {
      const r = parseAnswer(await ask(model, key, prompt(cfg, scope, w), q, shot.jpeg));
      shot = null; // drop the image
      if (!r.text) throw new Error(`${model}: no answer`);
      lastMore = r.more ? { text: r.more, at: Date.now() } : null;
      const note = redacted ? ' (I blacked out what looked like keys before peeking.)' : '';
      return { emotion: r.emotion, text: r.text + note, more: r.more || undefined, model, action: 'look_at_screen', redacted };
    } catch (err) { lastErr = err; console.error('[screen]', err.message); }
  }
  shot = null;
  return { emotion: 'sad', text: `I can't see clearly right now... (${String(lastErr?.message).slice(0, 80)})`, error: 'api' };
}

// A screenshot to send the user (Discord), through the same privacy checks and key black-out as look().
// Returns { jpeg, redacted } or a refusal reply ({ text, refused | error }).
async function snapshot({ scope } = {}, ctx = {}) {
  if (ctx.userText !== undefined && !SHOT.test(String(ctx.userText)) && !wantsLook(ctx.userText)) {
    return refuse('I only take screenshots when you ask me to, baka.');
  }
  const p = await prepare(scope, ctx, 'screenshot');
  if (p.reply) return p.reply;
  return { jpeg: p.shot.jpeg, redacted: p.redacted };
}

// Everything before the picture leaves the PC: budget, target window, private windows, capture, OCR black-out.
// Returns { shot: { jpeg, size }, w, scope, redacted, key } or { reply } when it won't (or can't) capture.
async function prepare(scope, ctx, why0) {
  const cfg = getCfg();
  const key = process.env[cfg.ai?.apiKeyEnv || 'OPENROUTER_API_KEY'];
  if (!key && why0 === 'look') return { reply: refuse('I need an OpenRouter key to see anything.') };
  if (!usage.allows('screen')) return { reply: refuse('Hmph. Today\'s AI budget is used up, so no screen looks until midnight. Raise the cap in Settings if you really need it.') };
  // The AI can't widen the look by itself: the whole display only when the user's own words ask for it.
  scope = scope === 'screen' && WHOLE.test(String(ctx.userText ?? '')) ? 'screen' : 'window';

  const t = await target(scope);
  if (t.error) return { reply: refuse(t.error) };
  const w = t.window;
  // Self-tests only look at the test window they name, never at whatever the user happens to have open.
  if (process.env.PET_SELFTEST_LOOK_TITLE && !(w && String(w.title || '').includes(process.env.PET_SELFTEST_LOOK_TITLE))) {
    return { reply: refuse(`[selftest] not the test window: ${w ? w.proc : 'none'}`) };
  }
  const terms = sensitiveTerms();
  // The target itself, and any visible window that would end up in the picture.
  const why = w && sensitive(w, terms);
  if (why) {
    guard.log(`refused ${scope}: target window is ${why} (${w.proc || '?'})`);
    return { reply: refuse(why === 'private' ? 'N-no! That window looks private. I\'m not looking at that one.'
      : `N-no way! That looks like ${why === 'password manager' ? 'your password manager' : `a ${why}`}. Secrets stay on your PC, baka.`) };
  }
  const list = await win32.visibleWindows();
  const area = scope === 'window' && w ? { x: w.x, y: w.y, w: w.w, h: w.h } : null;
  for (const v of list.ok ? list.windows || [] : []) {
    const vwhy = OWN.test(v.proc || '') ? null : sensitive(v, terms);
    if (!vwhy) continue;
    if (!area || overlaps(area, v)) {
      guard.log(`refused ${scope}: visible window is ${vwhy} (${v.proc || '?'})`);
      return { reply: refuse(`Hmph. Something private is open ("${String(v.title || v.proc).slice(0, 40)}"). Minimize it and ask again.`) };
    }
  }

  ctx.status?.('Looking…');
  let shot;
  try { shot = await capture(scope, w); }
  catch (err) { console.error('[screen] capture', err.message); return { reply: { emotion: 'sad', text: 'Ugh, I couldn\'t capture the screen.', error: 'capture' } }; }

  // Nothing leaves the PC until OCR has looked for keys and tokens.
  const g = await guardImage(shot.img);
  const where = w ? `${w.proc || '?'}` : 'display';
  const dump = (im, tag) => { // dev only (PET_REDACT_DUMP=file.jpg): save the redacted image to check the black-out
    if (process.env.PET_REDACT_DUMP) try { require('fs').writeFileSync(process.env.PET_REDACT_DUMP.replace(/(\.jpe?g)?$/i, `${tag}.jpg`), fit(im, MAX_EDGE).toJPEG(72)); } catch {}
  };
  if (g.error) {
    guard.log(`refused ${scope}: OCR unavailable (${g.error}), ${where}`);
    shot = null;
    return { reply: refuse('Hmm, I can\'t check that for secrets right now, so I won\'t send it. Try again in a bit?') };
  }
  if (g.refuse) {
    dump(g.img, '-refused');
    guard.log(`refused ${scope}: ${g.refuse} (${kindsText(g.kinds)}), ${where}, ocr ${g.ms} ms`);
    shot = null;
    return { reply: refuse(g.refuse === 'private key'
      ? 'Whoa, that\'s a private key! I\'m not sending that anywhere. Close it first.'
      : 'Eh?! That\'s full of API keys! Not sending that anywhere. Close it, then ask me again.') };
  }
  const redacted = g.kinds.length;
  if (redacted) guard.log(`redacted ${redacted} area(s) before sending (${kindsText(g.kinds)}), ${scope}, ${where}, ocr ${g.ms} ms`);
  const img = fit(g.img, MAX_EDGE);
  shot = { jpeg: img.toJPEG(72), size: img.getSize() };
  dump(img, '');
  console.log('[screen]', scope, w ? `${w.proc} "${(w.title || '').slice(0, 60)}"` : 'display', `${shot.size.width}x${shot.size.height}`, `${Math.round(shot.jpeg.length / 1024)} KB`, `ocr ${g.ms} ms`, redacted ? `${redacted} redacted` : '');
  return { shot, w, scope, redacted, key };
}

/** The last window the user was in that isn't the pet (her chat box takes the focus when they talk to her). */
const lastWindow = () => lastOther?.hwnd || null;

module.exports = { init, look, snapshot, SHOT, wantsLook, scopeFor, moreFor, remember, lastWindow, DEFAULT_MODEL };
