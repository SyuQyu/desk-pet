// Secret guard for the screen look: keeps API keys, tokens and private keys from leaving the PC.
// 1) windowLooksSecret(): refuses windows whose title/app shows a secrets file or a password manager.
// 2) scan(): reads on-device OCR output (win32.ocr, Windows.Media.Ocr) and finds key/token patterns,
//    giving the rectangles to black out, or `refuse` when the capture is a secrets file / private key.
// 3) redact(): paints those rectangles black on the bitmap before it is encoded and sent.
// 4) log(): one line per block in data/privacy.log (what kind, which window; never the text or the image).
const fs = require('fs');
const path = require('path');

// ---------- window titles / apps ----------
// Built in (always on), on top of learning.ignoreWindowsMatching. Matched against "proc\ntitle".
const SECRET_WINDOWS = [
  [/(^|[\s/\\"'(\[●*•])\.env(?!\.(example|sample|template|dist)\b)(\.[\w-]+)?(\b|$)/i, '.env file'],
  [/\bcredentials?(\.json|\.csv|\.xml|\.ya?ml)?\b/i, 'credentials'],
  [/\bid_(rsa|dsa|ecdsa|ed25519)\b/i, 'SSH key'],
  [/\.(pem|key|pfx|p12|jks|keystore|ppk|kdbx|asc|gpg)\b/i, 'key file'],
  [/\bsecrets?(\.\w+)?\b/i, 'secrets'],
  [/(^|[\s/\\])\.(npmrc|pypirc|netrc|pgpass|git-credentials|htpasswd)\b|(^|[\s/\\])\.(aws|ssh|docker)[\\/]|\bkubeconfig\b|\bwp-config\.php\b/i, 'config with credentials'],
  [/\b(1password|bitwarden|keepass(xc)?|lastpass|dashlane|enpass|nordpass|proton ?pass|roboform|keeper(desktop)?|credential manager|password manager|passwords?\b|authenticator|authy)\b/i, 'password manager'],
  [/\b(api[ _-]?keys?|access[ _-]?tokens?|personal access token|service[ _-]?account)\b/i, 'API keys page'],
];

function windowLooksSecret(proc, title) {
  const hay = `${proc || ''}\n${title || ''}`;
  for (const [re, why] of SECRET_WINDOWS) if (re.test(hay)) return why;
  return null;
}

// ---------- OCR text ----------
// OCR misreads look-alikes (I/1/l, O/0, S/5) and turns "_" into spaces, so prefixes are loose.
const TOKENS = [
  [/\bsk-(or-v1-|proj-|ant-|live-)?[A-Za-z0-9_-]{16,}/, 'OpenAI/OpenRouter key'],
  [/\bg[s5]k[_ ]?[A-Za-z0-9]{16,}/i, 'Groq key'],
  [/\bA[I1l|]za[0-9A-Za-z_-]{20,}/, 'Google API key'],
  [/\bGOC[S5]PX-[\w-]{10,}/i, 'Google client secret'],
  [/\bya29\.[\w.-]{20,}/, 'Google OAuth token'],
  [/\bgh[pousr][_ ][A-Za-z0-9]{20,}|\bgithub_pat_\w{20,}/i, 'GitHub token'],
  [/\b(AKIA|ASIA)[0-9A-Z]{12,}/, 'AWS key'],
  [/\bxox[abprs]-[\w-]{10,}/, 'Slack token'],
  [/\bhf_[A-Za-z0-9]{20,}/, 'Hugging Face token'],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}/, 'JWT'],
  [/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{16,}/, 'Stripe key'],
];
// NAME=value / NAME: value where NAME says it's a secret. The value is redacted (to the line's end,
// since OCR often drops or garbles it).
const NAMED = /\b[\w.-]*?(api[ _-]?key|apikey|secret|token|passw(or)?d|passwd|pwd|auth(?!or)|credential|private[ _-]?key|access[ _-]?key|client[ _-]?id|bearer|session[ _-]?id|cookie|signature|webhook)[\w-]*\s*["']?\s*(=|:|=>)/i;
// A long run of key-looking characters with both letters and digits (hex keys, base64 tokens).
const LONG = /[A-Za-z0-9_\-+/=]{32,}/g;
const longLooksKey = (s) => /\d/.test(s) && /[A-Za-z]/.test(s) && !/^(https?|www)/i.test(s) && !/[/]{2}/.test(s);
const PRIVATE_KEY = /BEGIN[\s\w]*PRIVATE KEY|PRIVATE KEY-{3,}|BEGIN OPENSSH|PuTTY-User-Key/i;
// First word of an env-file style line: ALL_CAPS identifier, maybe followed by "=".
const ENV_LINE = /^[A-Z][A-Z0-9_]{2,}(\s*[=:].*)?$/;

// lines: [{ w: [[text, x, y, w, h], ...] }] in the pixels of an image `imgW` wide.
// Returns { hits: [{ kind, rect }], refuse: reason | null }.
function scan(lines, imgW) {
  const hits = [];
  let named = 0, tokens = 0;
  const hitLines = [];
  const band = (words, x0) => {
    const y = Math.min(...words.map((w) => w[2])), y1 = Math.max(...words.map((w) => w[2] + w[4]));
    const pad = Math.max(3, Math.round((y1 - y) * 0.35));
    return { x: Math.max(0, Math.floor(x0) - 2), y: Math.max(0, y - pad), w: imgW - Math.max(0, Math.floor(x0) - 2), h: y1 - y + pad * 2 };
  };
  for (const line of lines || []) {
    const words = (line.w || []).filter((w) => Array.isArray(w) && w.length >= 5);
    if (!words.length) continue;
    // Line text with each word's start offset, so a match can be mapped back to a word and an x.
    let text = ''; const starts = [];
    for (const w of words) { if (text) text += ' '; starts.push(text.length); text += String(w[0]); }
    const xAt = (i) => { // x of character i in the line, interpolated inside its word
      let k = starts.length - 1; while (k > 0 && starts[k] > i) k--;
      const [t, x, , ww] = words[k];
      return x + (ww * Math.min(Math.max(0, i - starts[k]), t.length)) / Math.max(1, t.length);
    };
    if (PRIVATE_KEY.test(text)) return { hits, refuse: 'private key' };
    let from = null; let kind = null;
    for (const [re, k] of TOKENS) {
      const m = text.match(re);
      if (m && (from === null || m.index < from)) { from = m.index; kind = k; }
    }
    if (kind) tokens++;
    const n = text.match(NAMED);
    if (n) { named++; const at = n.index + n[0].length; if (from === null || at < from) { from = at; kind = kind || 'named secret'; } }
    if (from === null) {
      LONG.lastIndex = 0; let m;
      while ((m = LONG.exec(text))) if (longLooksKey(m[0])) { from = m.index; kind = 'long token'; break; }
    }
    if (from !== null) { hits.push({ kind, rect: band(words, xAt(from)) }); hitLines.push(words[0][1]); }
    else line.envLike = words.length <= 3 && ENV_LINE.test(text.trim().replace(/\s+/g, '_'));
  }
  // A secrets file: OCR drops values it can't read ("GITHUB_TOKEN=ghp_…" comes back as "GITHUB"),
  // so once something was found, black out the rest of every env-style line in the same column too.
  if (hits.length) {
    for (const line of lines || []) {
      if (!line.envLike) continue;
      const words = line.w; const x = words[0][1];
      if (!hitLines.some((hx) => Math.abs(hx - x) < 40)) continue;
      const first = words[0];
      hits.push({ kind: 'env line', rect: band(words, first[1] + Math.min(first[3], Math.max(8, first[3] * 0.5))) });
    }
  }
  // Several real key patterns at once: it's a secrets file; don't send even a redacted copy.
  const refuse = tokens >= 1 && named + tokens >= 4 ? 'secrets file' : null;
  return { hits, refuse };
}

// Black out rects on an Electron nativeImage (same pixel space). Returns a new nativeImage.
function redact(img, rects) {
  if (!rects.length) return img;
  const { nativeImage } = require('electron');
  const { width, height } = img.getSize();
  const bmp = Buffer.from(img.toBitmap()); // BGRA
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y));
    const x1 = Math.min(width, Math.ceil(r.x + r.w)), y1 = Math.min(height, Math.ceil(r.y + r.h));
    for (let y = y0; y < y1; y++) {
      const row = y * width * 4;
      bmp.fill(0, row + x0 * 4, row + x1 * 4);
      for (let x = x0; x < x1; x++) bmp[row + x * 4 + 3] = 255;
    }
  }
  return nativeImage.createFromBitmap(bmp, { width, height });
}

// ---------- plain text (clipboard.js) ----------
// The same patterns on text the user copied. Returns what it looks like ('GitHub token', 'private key',
// 'password', …) or null. A lone word that mixes 3+ kinds of characters is taken for a password.
function textSecret(text) {
  const s = String(text || '');
  if (PRIVATE_KEY.test(s)) return 'private key';
  // A link's path is not a key (its query string still is checked: "?api_key=…").
  const lines = s.replace(/\bhttps?:\/\/[^\s?#]+/gi, 'URL').split(/\r?\n/).map((l) => {
    let x = 0;
    return { w: l.split(/\s+/).filter(Boolean).map((t) => { const w = [t, x, 0, t.length * 8, 12]; x += (t.length + 1) * 8; return w; }) };
  });
  const r = scan(lines, 100000);
  if (r.refuse) return r.refuse;
  if (r.hits.length) return r.hits[0].kind === 'named secret' ? 'password or key' : r.hits[0].kind;
  const one = s.trim();
  if (!/\s/.test(one) && one.length >= 8 && one.length <= 128 && !/^(https?:|www\.|[\w.+-]+@[\w-]+\.)/i.test(one) && !/[\\/]/.test(one)) {
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(one)).length;
    if (kinds >= 3) return 'password';
  }
  return null;
}

// ---------- log ----------
let logFile = null;
function setDir(dir) { logFile = dir ? path.join(dir, 'data', 'privacy.log') : null; }
function log(what) {
  const line = `${new Date().toISOString()} ${what}`;
  console.log('[secretguard]', what);
  if (!logFile) return;
  try { fs.mkdirSync(path.dirname(logFile), { recursive: true }); fs.appendFileSync(logFile, line + '\n'); } catch {}
}

module.exports = { windowLooksSecret, scan, textSecret, redact, setDir, log, SECRET_WINDOWS };
