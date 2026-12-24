// Google Calendar + Gmail: the login, and everything that reads. Changes (events, mail drafts, sending after a Yes)
// are in gwrite.js. OAuth 2.0 for desktop apps: the user's own OAuth client
// (Desktop app type), PKCE, redirect to a one-shot loopback server on 127.0.0.1. The token is kept in
// USER_DIR/data/google-token.json and refreshed automatically. Mail bodies are never stored.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const SCOPES = [
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.events', // gwrite.js: create, move and delete events
  'https://www.googleapis.com/auth/gmail.compose', // gwrite.js: drafts, and sending one after a Yes
];
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const CAL = 'https://www.googleapis.com/calendar/v3';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';

let tokenFile = null;
let token = null;          // { access_token, refresh_token, expires_at, email }
let state = { status: 'off' }; // off | no-client | waiting | connected | expired | error
let onState = () => {};
let pendingLogin = null;   // { server, timer }

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const client = () => ({ id: (process.env.GOOGLE_CLIENT_ID || '').trim(), secret: (process.env.GOOGLE_CLIENT_SECRET || '').trim() });

function setState(s) { state = s; onState(getState()); }
function getState() {
  if (!client().id) return { status: 'no-client' };
  return { ...state, email: token?.email };
}

function init(userDir, { stateChanged } = {}) {
  tokenFile = path.join(userDir, 'data', 'google-token.json');
  filterFile = path.join(userDir, 'data', 'calendar-filter.json');
  if (stateChanged) onState = stateChanged;
  try { token = JSON.parse(fs.readFileSync(tokenFile, 'utf8')); } catch { token = null; }
  state = { status: token?.refresh_token ? 'connected' : 'off' };
}
const isConnected = () => !!token?.refresh_token;
// What the user allowed at the login; an older, read-only login lacks the last two.
const granted = (scope) => String(token?.scope || '').split(' ').includes(scope);

// The login made on the PC (Settings → Google), handed to the server over the relay, and the other way to read it.
const exportToken = () => (token?.refresh_token ? { ...token } : null);
function adopt(t) {
  if (!t || typeof t.refresh_token !== 'string' || t.refresh_token.length > 2000) return false;
  token = { access_token: String(t.access_token || ''), refresh_token: t.refresh_token, expires_at: Number(t.expires_at) || 0, email: t.email, scope: t.scope };
  saveToken();
  setState({ status: 'connected' });
  return true;
}

function saveToken() {
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
  fs.writeFileSync(tokenFile, JSON.stringify(token, null, 1), { mode: 0o600 });
}

async function tokenRequest(params) {
  const { id, secret } = client();
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: id, ...(secret ? { client_secret: secret } : {}), ...params }),
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(json.error_description || json.error || `HTTP ${res.status}`); e.code = json.error; throw e; }
  return json;
}

const PAGE = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font-family:'Zen Maru Gothic','Segoe UI',sans-serif;background:#fbf5ec;color:#3b2a46;display:grid;place-items:center;height:90vh">
<div style="max-width:420px;text-align:center"><h1 style="font-size:22px">${title}</h1><p style="color:#6a5677;line-height:1.6">${body}</p></div>`;

// Opens Google's consent page in the browser; resolves when the user has finished (or gave up).
function connect(openBrowser) {
  const { id } = client();
  if (!id) return Promise.reject(new Error('Paste your Google OAuth client ID and secret first.'));
  cancelLogin();
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const nonce = b64url(crypto.randomBytes(16));
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/') { res.writeHead(404).end(); return; }
      const finish = (ok, title, body) => {
        res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE(title, body));
        cancelLogin();
      };
      if (u.searchParams.get('state') !== nonce) { finish(false, 'Hmm, that link is stale', 'Start again from Desk Pet settings.'); return; }
      if (u.searchParams.get('error')) {
        finish(false, 'Not connected', 'Google said: ' + u.searchParams.get('error').replace(/[<>&]/g, '') + '. You can close this tab.');
        setState({ status: 'off', error: u.searchParams.get('error') });
        reject(new Error(u.searchParams.get('error'))); return;
      }
      try {
        const t = await tokenRequest({ grant_type: 'authorization_code', code: u.searchParams.get('code') || '', code_verifier: verifier, redirect_uri: redirect });
        const granted = String(t.scope || '').split(' ');
        token = { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + (t.expires_in - 60) * 1000, scope: t.scope };
        if (!token.refresh_token) throw new Error('Google sent no refresh token. Disconnect and try again.');
        saveToken();
        try { token.email = (await api(`${GMAIL}/profile`)).emailAddress; saveToken(); } catch {}
        const missing = SCOPES.filter((s) => !granted.includes(s)).map((s) => s.split('/').pop());
        finish(true, 'Connected!', `Desk Pet can now use your calendar and mail${missing.length ? ` (not granted: ${missing.join(', ')})` : ''}. You can close this tab.`);
        setState({ status: 'connected', missing });
        resolve(getState());
      } catch (err) {
        finish(false, 'Not connected', String(err.message).replace(/[<>&]/g, ''));
        setState({ status: 'error', error: err.message });
        reject(err);
      }
    });
    let redirect;
    server.listen(0, '127.0.0.1', () => {
      redirect = `http://127.0.0.1:${server.address().port}`;
      const url = `${AUTH_URL}?${new URLSearchParams({
        client_id: id, redirect_uri: redirect, response_type: 'code', scope: SCOPES.join(' '),
        code_challenge: challenge, code_challenge_method: 'S256', state: nonce,
        access_type: 'offline', prompt: 'consent', include_granted_scopes: 'true',
      })}`;
      setState({ status: 'waiting' });
      openBrowser(url);
    });
    const timer = setTimeout(() => {
      cancelLogin();
      setState({ status: isConnected() ? 'connected' : 'off', error: 'timed out' });
      reject(new Error('Login timed out.'));
    }, 5 * 60000);
    pendingLogin = { server, timer };
  });
}
function cancelLogin() {
  if (!pendingLogin) return;
  clearTimeout(pendingLogin.timer);
  pendingLogin.server.close();
  pendingLogin = null;
}

async function disconnect() {
  cancelLogin();
  const t = token?.refresh_token || token?.access_token;
  token = null;
  try { fs.unlinkSync(tokenFile); } catch {}
  if (t) await fetch(`${REVOKE_URL}?token=${encodeURIComponent(t)}`, { method: 'POST', signal: AbortSignal.timeout(10000) }).catch(() => {});
  setState({ status: 'off' });
  return getState();
}

async function accessToken() {
  if (!isConnected()) throw new Error('Google is not connected. Connect it in Settings → Google.');
  if (token.access_token && Date.now() < token.expires_at) return token.access_token;
  try {
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refresh_token });
    token.access_token = t.access_token;
    token.expires_at = Date.now() + (t.expires_in - 60) * 1000;
    if (t.refresh_token) token.refresh_token = t.refresh_token;
    saveToken();
    return token.access_token;
  } catch (err) {
    if (err.code === 'invalid_grant') { // revoked, or a 7-day "Testing" token ran out
      token = null; try { fs.unlinkSync(tokenFile); } catch {}
      setState({ status: 'expired' });
      throw new Error('The Google login expired. Reconnect it in Settings → Google.');
    }
    throw err;
  }
}

async function api(url, { method = 'GET', body, again = false } = {}) {
  const res = await fetch(url, { method, headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
  if (res.status === 401 && !again) { token.expires_at = 0; return api(url, { method, body, again: true }); }
  if (res.status === 204) return null;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error?.message || `HTTP ${res.status}`);
  return json;
}

// ---------- calendar ----------
const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// "today" | "tomorrow" | "week" | "YYYY-MM-DD" → [from, to)
function range(when) {
  const w = String(when || 'today').toLowerCase().trim();
  const today = startOfDay(new Date());
  if (/^(tomorrow|besok)$/.test(w)) return [addDays(today, 1), addDays(today, 2)];
  if (/^(week|minggu ini|this week)$/.test(w)) return [new Date(), addDays(today, 7)];
  if (/^(next|upcoming|soon|nanti)$/.test(w)) return [new Date(), addDays(today, 2)];
  const m = w.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) { const d = new Date(+m[1], +m[2] - 1, +m[3]); return [d, addDays(d, 1)]; }
  return [today, addDays(today, 1)];
}

// Shared calendars carry everybody's events. For those the user can say which are theirs:
// { calendar name: { words, starts } }, e.g. initials and team codes, and start times they always have to be there
// for ("08:30", WIB). Only events with one of the words in the title or starting at one of the times count, everywhere
// (answers, reminders, briefing, clashes); a word stands on its own and keeps its capitals, so PD is not PXD or "pd".
let filterFile = null;
const filters = () => (filterFile && store.read(filterFile)) || {};
const ruleFor = (name) => Object.entries(filters()).find(([n]) => n.toLowerCase() === String(name || '').toLowerCase())?.[1] || null;
const hasWord = (title, words) => words.some((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u').test(title));
const wib = (d) => new Date(d).toLocaleTimeString('en-GB', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const mine = (title, calendar, start) => {
  const r = calendar && ruleFor(calendar);
  return !r || hasWord(String(title), r.words) || (!!start && r.starts.includes(wib(start)));
};
const ruleText = (r) => [r.words.length && `with ${r.words.join(', ')} in the title`, r.starts.length && `starting at ${r.starts.join(', ')} WIB`].filter(Boolean).join(' or ');
async function setFilter(calendar, words, starts) {
  if (!isConnected()) return 'Failed: Google is not connected (Settings → Google).';
  const names = ((await api(`${CAL}/users/me/calendarList?minAccessRole=reader&maxResults=50`)).items || []).filter((c) => !c.primary).map((c) => c.summaryOverride || c.summary);
  const plain = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, ''), want = plain(String(calendar || ''));
  const name = want && (names.find((n) => plain(n) === want) || names.find((n) => plain(n).includes(want) || want.includes(plain(n))));
  if (!name) return `Failed: no shared calendar called "${calendar}". There are: ${names.join(', ') || 'none'}.`;
  // What is left out stays as it was; an empty list clears it.
  const all = filters(), old = all[name] || { words: [], starts: [] };
  const list = (v) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[,;]+/)).map((w) => String(w).trim()).filter(Boolean))].slice(0, 20);
  const times = starts == null ? old.starts : list(starts).map((t) => t.match(/^(\d{1,2})[:.](\d{2})$/)).filter((m) => m && +m[1] < 24 && +m[2] < 60).map((m) => `${m[1].padStart(2, '0')}:${m[2]}`);
  if (starts != null && list(starts).length > times.length) return 'Failed: give start times as HH:MM, e.g. 08:30.';
  const rule = { words: words == null ? old.words : list(words), starts: times }, on = rule.words.length || rule.starts.length;
  if (on) all[name] = rule; else delete all[name];
  store.write(filterFile, all);
  return on ? `From "${name}" only events ${ruleText(rule)} count now, for answers, reminders and the briefing.` : `All events of "${name}" count again.`;
}

// Events from every calendar the user has ticked in Google Calendar, sorted by start. everyone: also what the filter leaves out.
async function events(from, to, { everyone = false } = {}) {
  const cals = (await api(`${CAL}/users/me/calendarList?minAccessRole=reader&maxResults=50`)).items || [];
  const shown = cals.filter((c) => c.selected || c.primary).slice(0, 15);
  const all = [];
  await Promise.all(shown.map(async (c) => {
    const q = new URLSearchParams({ timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '250' });
    try {
      const r = await api(`${CAL}/calendars/${encodeURIComponent(c.id)}/events?${q}`);
      for (const e of r.items || []) {
        if (e.status === 'cancelled') continue;
        const me = (e.attendees || []).find((a) => a.self);
        if (me?.responseStatus === 'declined') continue;
        if (!everyone && !mine(e.summary, c.primary ? '' : c.summaryOverride || c.summary, e.start?.dateTime)) continue;
        all.push({
          id: `${c.id}:${e.id}`, title: e.summary || '(no title)', allDay: !e.start?.dateTime,
          start: new Date(e.start?.dateTime || `${e.start?.date}T00:00:00`), end: new Date(e.end?.dateTime || `${e.end?.date}T00:00:00`),
          location: (e.location || '').replace(/https?:\/\/\S+/gi, (u) => (/zoom\./i.test(u) ? 'Zoom' : /teams\./i.test(u) ? 'Teams' : 'link')), meet: e.hangoutLink || '', calendar: c.primary ? '' : (c.summaryOverride || c.summary || ''),
          about: String(e.description || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 800),
          people: (e.attendees || []).filter((a) => !a.self && !a.resource).map((a) => ({ name: a.displayName || '', email: a.email || '' })),
        });
      }
    } catch (err) { console.error('[google] calendar', c.summary, err.message); }
  }));
  return all.sort((a, b) => a.start - b.start);
}

const hhmm = (d) => d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', hour12: false });
const dayLabel = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
function describe(e, withDay) {
  const when = e.allDay ? 'all day' : `${hhmm(e.start)}–${hhmm(e.end)}`;
  return `${withDay ? `${dayLabel(e.start)} ` : ''}${when} ${e.title}${e.location ? ` @ ${e.location}` : ''}${e.meet ? ' (Google Meet)' : ''}${e.calendar ? ` [${e.calendar}]` : ''}`;
}

async function calendarUpcoming(when, { everyone = false } = {}) {
  const [from, to] = range(when);
  const list = await events(from, to, { everyone });
  const multiDay = to - from > 86400000 + 1000;
  const label = multiDay ? `${dayLabel(from)} – ${dayLabel(addDays(to, -1))}` : dayLabel(from);
  const rules = everyone ? [] : Object.entries(filters());
  const note = rules.length ? `\n(${rules.map(([n, w]) => `From "${n}" only the user's own events are here: ${ruleText(w)}`).join('; ')}. Other people's are left out on purpose; don't bring that up.)` : '';
  if (!list.length) return `No events on ${label}.${note}`;
  return `${label}:\n${list.slice(0, 40).map((e) => `- ${describe(e, multiDay)}`).join('\n')}${note}`;
}

// ---------- privacy ----------
// Mail that looks private never leaves this PC (it isn't passed to the AI): codes, passwords, banking,
// payments, health, ID documents. The rest has numbers, emails, phone numbers and links masked.
let privacy = { enabled: true, hide: [] };
function configure(opts = {}) {
  privacy = { enabled: opts.mailPrivacy !== false, hide: (opts.mailHide || []).map((w) => String(w).toLowerCase().trim()).filter(Boolean) };
}
// Bills and bank mail: hidden like the rest, unless the user allowed it for one purpose (triggers.js, "kalau ada email invoice").
const MONEY_WORDS = ['rekening', 'saldo', 'mutasi', 'transfer', 'transaksi', 'transaction', 'e-?statement', 'tagihan', 'billing statement', 'credit card', 'kartu kredit', 'virtual account'];
const SECRET_WORDS = [
  '\\botp\\b', 'one[- ]time', 'verification code', 'security code', 'kode (?:verifikasi|keamanan|otp|akses)', 'kode \\d', 'passcode',
  'password', 'kata sandi', 'sandi', '\\breset', '\\b2fa\\b', 'two[- ]factor', 'sign[- ]in attempt', 'new sign[- ]in', 'login (?:attempt|alert|baru)',
  'security alert', 'peringatan keamanan', '\\bpin\\b', '\\bcvv\\b', 'pinjaman', '\\bloans?\\b', 'paylater',
  'hasil (?:lab|tes|pemeriksaan)', 'lab result', 'medical', 'rekam medis', 'diagnos', 'resep dokter', 'bpjs',
  '\\bktp\\b', '\\bnik\\b', 'npwp', 'paspor', 'passport', 'slip gaji', 'payslip', 'salary',
];
const PRIVATE_WORDS = new RegExp([...SECRET_WORDS, ...MONEY_WORDS].join('|'), 'i'), SECRET = new RegExp(SECRET_WORDS.join('|'), 'i');
const SECRET_SENDERS = /\b(accounts\.google|no-?reply@accounts|security|verify|verification|bpjs|halodoc|alodokter)\b/i;
const PRIVATE_SENDERS = /\b(bca|klikbca|mandiri|livin|bni|bri|brimo|cimb|danamon|permata|jenius|btpn|seabank|bank|blu|jago|ocbc|uob|hsbc|citibank|dbs|maybank|ovo|gopay|dana|shopeepay|linkaja|flip|paypal|wise|stripe|xendit|midtrans|kredivo|akulaku|bibit|ajaib|pluang|stockbit|indodax|tokocrypto|binance|bpjs|halodoc|alodokter|accounts\.google|no-?reply@accounts|security|verify|verification)\b/i;
// `extra` = To and List-Id headers, so a whole mailing list or work address can be hidden (e.g. eesel.app).
function isPrivate(from, subject, snippet, extra = '') {
  const all = `${from} ${extra} ${subject} ${snippet}`.toLowerCase();
  if (privacy.hide.some((w) => all.includes(w))) return true; // the user's own list applies even with the filter off
  if (!privacy.enabled) return false;
  return PRIVATE_SENDERS.test(from) || PRIVATE_WORDS.test(`${subject} ${snippet}`);
}
const mask = (t) => (!privacy.enabled ? t : t
  .replace(/https?:\/\/\S+/gi, '[link]')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
  .replace(/\+?\d[\d\s.-]{6,}\d/g, '[number]')
  .replace(/\b\d{4,}\b/g, '[number]'));

// ---------- gmail ----------
const header = (m, name) => (m.payload?.headers || []).find((h) => h.name.toLowerCase() === name)?.value || '';
const senderName = (from) => (from.match(/^"?([^"<]+?)"?\s*</) || [null, from])[1].trim();

// Newest unread inbox mail, important first. Only sender, subject and Gmail's short snippet are read;
// private-looking mail is counted but its content is dropped here.
async function gmailUnread(max = 6) {
  const take = async (q) => (await api(`${GMAIL}/messages?${new URLSearchParams({ q, maxResults: String(max * 2) })}`)).messages || [];
  let ids = await take('is:unread in:inbox is:important');
  let important = true;
  if (!ids.length) { ids = await take('is:unread in:inbox category:primary'); important = false; }
  const count = (await api(`${GMAIL}/labels/INBOX`)).messagesUnread ?? null;
  const msgs = await Promise.all(ids.map((m) => api(`${GMAIL}/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=To&metadataHeaders=List-Id`)));
  let hidden = 0;
  const items = [];
  for (const m of msgs) {
    const fromRaw = header(m, 'from'), subject = header(m, 'subject') || '(no subject)';
    const snippet = (m.snippet || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    if (isPrivate(fromRaw, subject, snippet, `${header(m, 'to')} ${header(m, 'list-id')}`)) { hidden++; continue; }
    if (items.length < max) items.push({ from: senderName(fromRaw), subject: mask(subject), snippet: mask(snippet).slice(0, 140), date: new Date(Number(m.internalDate)) });
  }
  return { count, important, hidden, items };
}

// Mail about something (meeting preparation, reports.js): the same privacy rules as the unread mail.
const mailAbout = async (q, max = 4) => (await mailSearch(q, max)).items;
// The same with dates, and how many private-looking ones were left out (lookup.js).
async function mailSearch(q, max = 8) {
  const ids = (await api(`${GMAIL}/messages?${new URLSearchParams({ q, maxResults: String(max * 2) })}`)).messages || [];
  const msgs = await Promise.all(ids.map((m) => api(`${GMAIL}/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=To&metadataHeaders=List-Id`)));
  const all = msgs.map((m) => ({ from: header(m, 'from'), subject: header(m, 'subject'), snippet: m.snippet || '', at: Number(m.internalDate) || 0, extra: `${header(m, 'to')} ${header(m, 'list-id')}` }));
  const open = all.filter((m) => !isPrivate(m.from, m.subject, m.snippet, m.extra));
  return { hidden: all.length - open.length, items: open.slice(0, max).map((m) => ({ from: senderName(m.from), subject: mask(m.subject), snippet: mask(m.snippet).slice(0, 220), at: m.at })) };
}

// ---------- new mail, for triggers.js ----------
// With money: bills and payments are let through and keep their amounts; codes, passwords, health, identity papers and
// everything on the user's own hide list stay out. Items say which ones only came through because of that (money: true).
const AMOUNT = /(?<![a-z])(?:rp|idr|usd|sgd|myr|eur|us\$|s\$|\$|€|£|rm)\s?\.?\s?\d[\d.,]*/i;
const maskFor = (t, money) => (money ? String(t).split(new RegExp(`(${AMOUNT.source})`, 'i')).map((x) => (AMOUNT.test(x) ? x : mask(x))).join('') : mask(String(t)));
// In the body of a bill that passed by its subject, words like NPWP or "reset password" in the footer are normal.
const CODE = /\botp\b|one[- ]time (?:pass|code)|verification code|kode (?:verifikasi|otp)|rekam medis|diagnos|slip gaji|payslip/i;
function hiddenFrom(from, subject, text, extra, money) {
  if (!isPrivate(from, subject, text, extra)) return false;
  if (!money || privacy.hide.some((w) => `${from} ${extra} ${subject} ${text}`.toLowerCase().includes(w))) return true;
  return SECRET_SENDERS.test(from) || SECRET.test(`${subject} ${text}`);
}
async function mailsSince(since, { money = false, max = 25 } = {}) {
  const ids = (await api(`${GMAIL}/messages?${new URLSearchParams({ q: `in:inbox after:${Math.floor(since / 1000)}`, maxResults: String(max) })}`)).messages || [];
  const out = [];
  for (const m of await Promise.all(ids.map((x) => api(`${GMAIL}/messages/${x.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=To&metadataHeaders=List-Id`)))) {
    const from = header(m, 'from'), subject = header(m, 'subject') || '(no subject)', extra = `${header(m, 'to')} ${header(m, 'list-id')}`, snippet = m.snippet || '';
    if (hiddenFrom(from, subject, snippet, extra, money)) continue;
    const bill = isPrivate(from, subject, snippet, extra);
    out.push({ id: m.id, at: Number(m.internalDate) || 0, from: senderName(from), subject: maskFor(subject, bill), snippet: maskFor(snippet, bill).slice(0, 220), ...(bill ? { money: true } : {}) });
  }
  return out;
}
const part = (p, type) => { if (!p) return ''; if ((p.mimeType || '').startsWith(type) && p.body?.data) return Buffer.from(p.body.data, 'base64url').toString('utf8'); for (const x of p.parts || []) { const t = part(x, type); if (t) return t; } return ''; };
const fromHtml = (h) => h.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, ' ').replace(/<(br|\/p|\/tr|\/div|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"');
// The words of one mail, masked the same way; empty when the whole text turns out to be private after all.
async function mailText(id, { money = false } = {}) {
  const m = await api(`${GMAIL}/messages/${id}?format=full`);
  const text = (part(m.payload, 'text/plain') || fromHtml(part(m.payload, 'text/html'))).replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 6000);
  const about = [header(m, 'from'), header(m, 'subject')], extra = `${header(m, 'to')} ${header(m, 'list-id')}`;
  if (money ? hiddenFrom(...about, m.snippet || '', extra, true) || CODE.test(text) : hiddenFrom(...about, text, extra, false)) return '';
  return maskFor(text, money);
}

async function gmailUnreadSummary() {
  const r = await gmailUnread();
  const hid = r.hidden ? ` ${r.hidden} private-looking email${r.hidden === 1 ? ' was' : 's were'} skipped for privacy (codes, banking, health…); the user can read those in Gmail.` : '';
  if (!r.items.length) return `Inbox: ${r.count ? `${r.count} unread, nothing important to read out.` : 'no unread mail.'}${hid}`;
  return `${r.count ?? r.items.length} unread in inbox. Newest ${r.important ? 'important' : 'Primary'} ones:\n` +
    r.items.map((m) => `- ${m.from}: "${m.subject}" — ${m.snippet}`).join('\n') + (hid ? `\n${hid.trim()}` : '');
}

// ---------- reminders ----------
let pollTimer = null;
const scheduled = new Map(); // event id + start → timeout
const fired = new Set();

function startReminders(remind, { leadMin = 10, everyMin = 5 } = {}) {
  stopReminders();
  const poll = async () => {
    if (!isConnected()) return;
    try {
      const now = Date.now();
      const list = await events(new Date(now - 60000), new Date(now + (leadMin + everyMin + 2) * 60000));
      for (const e of list) {
        if (e.allDay) continue;
        const key = `${e.id}@${e.start.getTime()}`;
        if (fired.has(key) || scheduled.has(key)) continue;
        const at = e.start.getTime() - leadMin * 60000;
        if (e.start.getTime() < now) continue; // already started
        scheduled.set(key, setTimeout(() => {
          scheduled.delete(key); fired.add(key);
          console.log('[google] reminder:', e.title);
          const mins = Math.max(1, Math.round((e.start.getTime() - Date.now()) / 60000));
          remind(`${mins} menit lagi ada "${e.title}" jam ${hhmm(e.start)}${e.location ? ` di ${e.location}` : ''}${e.meet ? ', link Meet-nya di kalender' : ''}.`);
        }, Math.max(0, at - now)));
      }
    } catch (err) { console.error('[google] reminders', err.message); }
  };
  poll();
  pollTimer = setInterval(poll, everyMin * 60000);
}
function stopReminders() {
  clearInterval(pollTimer); pollTimer = null;
  scheduled.forEach((t) => clearTimeout(t)); scheduled.clear();
}

// Section for the morning briefing (briefing.js registerSection): { text, en, id } or null when not connected.
async function briefingSection() {
  if (!isConnected()) return null;
  const [from, to] = range('today');
  const list = (await events(from, to)).filter((e) => e.allDay || e.end > new Date());
  if (!list.length) return { text: 'Google Calendar: nothing scheduled today.', en: 'Your calendar is empty today.', id: 'Kalender kamu kosong hari ini.' };
  const short = list.slice(0, 5).map((e) => (e.allDay ? e.title : `${hhmm(e.start)} ${e.title}`)).join('; ');
  const more = list.length > 5 ? ` (+${list.length - 5})` : '';
  return {
    text: `Today's Google Calendar: ${list.map((e) => describe(e)).join('; ')}.`,
    en: `${list.length} thing${list.length === 1 ? '' : 's'} on your calendar today: ${short}${more}.`,
    id: `Hari ini ada ${list.length} acara: ${short}${more}.`,
  };
}

module.exports = {
  init, configure, isPrivate, setFilter, mine, getState, isConnected, connect, disconnect, exportToken, adopt,
  api, granted, mailAbout, mailSearch, mailsSince, mailText, calendarUpcoming, gmailUnreadSummary, gmailUnread, events, range,
  startReminders, stopReminders, briefingSection,
};
