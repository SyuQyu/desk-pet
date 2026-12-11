// Spotify: "puterin lagu yang santai", "lagu apa ini?", "skip", "kecilin volume", "simpan lagu ini".
// OAuth 2.0 Authorization Code with PKCE (no client secret): the user's own Spotify developer app,
// redirect to a one-shot loopback server on http://127.0.0.1:<port>/callback (the exact URI has to be
// registered in the app, so the port is fixed). Token in USER_DIR/data/spotify-token.json, refreshed
// automatically.
//
// Playback control through the Web API needs Spotify Premium. Without Premium, or before connecting,
// she falls back to the Windows media keys and to spotify: links that open the desktop app, and says
// so once.
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const SCOPES = [
  'user-read-playback-state', 'user-modify-playback-state', 'user-read-currently-playing',
  'playlist-read-private', 'user-library-modify',
];
// Premium or Free: /me no longer says (2026 Web API), so a 403 PREMIUM_REQUIRED on a player call marks it.
const AUTH_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API = 'https://api.spotify.com/v1';
const PORT = Number(process.env.SPOTIFY_REDIRECT_PORT) || 8974;
const REDIRECT = `http://127.0.0.1:${PORT}/callback`;

let tokenFile = null;
let token = null;          // { access_token, refresh_token, expires_at, name, product }
let state = { status: 'off' }; // off | no-client | waiting | connected | expired | error
let onState = () => {};
let pendingLogin = null;   // { server, timer }
let fallbackSaid = false;  // the "no Premium / not connected" line is said once per run
let opener = (url) => require('electron').shell.openExternal(url);

const b64url = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const clientId = () => (process.env.SPOTIFY_CLIENT_ID || '').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function setState(s) { state = s; onState(getState()); }
function getState() {
  if (!clientId()) return { status: 'no-client', redirect: REDIRECT };
  return { ...state, name: token?.name, product: token?.product, redirect: REDIRECT };
}

function init(userDir, { stateChanged, open } = {}) {
  tokenFile = path.join(userDir, 'data', 'spotify-token.json');
  if (stateChanged) onState = stateChanged;
  if (open) opener = open;
  try { token = JSON.parse(fs.readFileSync(tokenFile, 'utf8')); } catch { token = null; }
  state = { status: token?.refresh_token ? 'connected' : 'off' };
}
const isConnected = () => !!(clientId() && token?.refresh_token);
const isPremium = () => token?.product !== 'free' && token?.product !== 'open';

function saveToken() {
  fs.mkdirSync(path.dirname(tokenFile), { recursive: true });
  fs.writeFileSync(tokenFile, JSON.stringify(token, null, 1), { mode: 0o600 });
}

async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId(), ...params }),
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(json.error_description || json.error || `HTTP ${res.status}`); e.code = json.error; throw e; }
  return json;
}

const PAGE = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title>
<body style="font-family:'Zen Maru Gothic','Segoe UI',sans-serif;background:#fbf5ec;color:#3b2a46;display:grid;place-items:center;height:90vh">
<div style="max-width:420px;text-align:center"><h1 style="font-size:22px">${title}</h1><p style="color:#6a5677;line-height:1.6">${body}</p></div>`;
const esc = (s) => String(s).replace(/[<>&"]/g, '');

// Opens Spotify's consent page in the browser; resolves when the user has finished (or gave up).
function connect(openBrowser = opener) {
  if (!clientId()) return Promise.reject(new Error('Paste your Spotify client ID first.'));
  cancelLogin();
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const nonce = b64url(crypto.randomBytes(16));
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/callback') { res.writeHead(404).end(); return; }
      const finish = (ok, title, body) => {
        res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' }).end(PAGE(title, body));
        cancelLogin();
      };
      if (u.searchParams.get('state') !== nonce) { finish(false, 'Hmm, that link is stale', 'Start again from Desk Pet settings.'); return; }
      if (u.searchParams.get('error')) {
        finish(false, 'Not connected', `Spotify said: ${esc(u.searchParams.get('error'))}. You can close this tab.`);
        setState({ status: 'off', error: u.searchParams.get('error') });
        reject(new Error(u.searchParams.get('error'))); return;
      }
      try {
        const t = await tokenRequest({ grant_type: 'authorization_code', code: u.searchParams.get('code') || '', code_verifier: verifier, redirect_uri: REDIRECT });
        token = { access_token: t.access_token, refresh_token: t.refresh_token, expires_at: Date.now() + (t.expires_in - 60) * 1000, scope: t.scope };
        if (!token.refresh_token) throw new Error('Spotify sent no refresh token. Try again.');
        saveToken();
        try { const me = await api('GET', '/me'); token.name = me.display_name || me.id; token.product = me.product; saveToken(); } catch {}
        const note = token.product && !isPremium()
          ? ' Your account is Spotify Free, so she can read what is playing and save songs, but playing and skipping go through the media keys.' : '';
        finish(true, 'Connected!', `Desk Pet can now control your Spotify.${note} You can close this tab.`);
        fallbackSaid = false;
        setState({ status: 'connected' });
        resolve(getState());
      } catch (err) {
        finish(false, 'Not connected', esc(err.message));
        setState({ status: 'error', error: err.message });
        reject(err);
      }
    });
    server.on('error', (err) => {
      cancelLogin();
      const msg = err.code === 'EADDRINUSE' ? `Port ${PORT} is busy; close what uses it, or set SPOTIFY_REDIRECT_PORT and register that redirect URI.` : err.message;
      setState({ status: 'error', error: msg });
      reject(new Error(msg));
    });
    server.listen(PORT, '127.0.0.1', () => {
      const url = `${AUTH_URL}?${new URLSearchParams({
        client_id: clientId(), response_type: 'code', redirect_uri: REDIRECT, scope: SCOPES.join(' '),
        code_challenge_method: 'S256', code_challenge: challenge, state: nonce,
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

// Spotify has no token revocation endpoint: forgetting the token is the disconnect. The user can also
// remove the app at spotify.com/account/apps.
async function disconnect() {
  cancelLogin();
  token = null;
  try { fs.unlinkSync(tokenFile); } catch {}
  setState({ status: 'off' });
  return getState();
}

async function accessToken() {
  if (!isConnected()) throw Object.assign(new Error('Spotify is not connected.'), { code: 'not-connected' });
  if (token.access_token && Date.now() < token.expires_at) return token.access_token;
  try {
    const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refresh_token });
    token.access_token = t.access_token;
    token.expires_at = Date.now() + (t.expires_in - 60) * 1000;
    if (t.refresh_token) token.refresh_token = t.refresh_token; // Spotify rotates refresh tokens
    saveToken();
    return token.access_token;
  } catch (err) {
    if (err.code === 'invalid_grant') {
      token = null; try { fs.unlinkSync(tokenFile); } catch {}
      setState({ status: 'expired' });
      throw Object.assign(new Error('The Spotify login expired. Reconnect it in Settings → Spotify.'), { code: 'not-connected' });
    }
    throw err;
  }
}

// One Web API call. Errors carry .code: 'premium' (needs Premium), 'no-device', 'not-connected', or the HTTP status.
async function api(method, url, body, retried = 0) {
  const res = await fetch(url.startsWith('http') ? url : API + url, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 401 && !retried) { token.expires_at = 0; return api(method, url, body, 1); }
  if (res.status === 429 && retried < 2) {
    await sleep(Math.min(5, Number(res.headers.get('retry-after')) || 1) * 1000);
    return api(method, url, body, retried + 1);
  }
  if (res.status === 204 || res.status === 202) return null;
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (!res.ok) {
    const reason = json?.error?.reason || '';
    const msg = json?.error?.message || `HTTP ${res.status}`;
    const code = reason === 'PREMIUM_REQUIRED' || (res.status === 403 && /premium/i.test(msg)) ? 'premium'
      : reason === 'NO_ACTIVE_DEVICE' || (res.status === 404 && /device/i.test(msg)) ? 'no-device' : res.status;
    if (code === 'premium' && token && token.product !== 'free') { token.product = 'free'; saveToken(); }
    throw Object.assign(new Error(msg), { code, status: res.status });
  }
  return json;
}

// ---------- local fallbacks (no Web API) ----------
const MEDIA_KEYS = { play_pause: 179, next: 176, previous: 177, volume_up: 175, volume_down: 174 };
function ps(script) {
  return new Promise((resolve) => {
    let out = '';
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
    p.stdout.on('data', (d) => { out += d; });
    p.on('exit', () => resolve(out.trim())); p.on('error', () => resolve(''));
  });
}
const mediaKey = (k, n = 1) => ps(`$w=New-Object -ComObject WScript.Shell; 1..${Math.min(10, Math.max(1, n))} | % { $w.SendKeys([char]${MEDIA_KEYS[k]}) }`);
// The desktop app's window title is "Artist - Song" while playing, "Spotify Free/Premium" when paused.
async function windowTitle() {
  return ps("(Get-Process Spotify -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle } | Select-Object -First 1).MainWindowTitle");
}
const openUri = (uri) => opener(uri);

// Said once per run, then the fallback works quietly.
function fallbackNote(why) {
  if (fallbackSaid) return '';
  fallbackSaid = true;
  return why === 'premium'
    ? ' (Tell the user once: their Spotify is Free, and Spotify only lets apps control playback for Premium, so you used the media keys / opened the Spotify app instead.)'
    : ' (Tell the user once: Spotify isn\'t connected yet, so you used the media keys / opened the Spotify app; connecting it in Settings → Spotify lets you pick songs and read what\'s playing.)';
}

// ---------- moods ----------
// Mood words → what to look for in the user's own playlists first, then a Spotify search.
const MOODS = [
  { words: /\b(santai|chill|relax\w*|rileks|kalem|calm|adem|nyantai)\b/i, own: /chill|santai|relax|calm|soft/i, search: 'chill vibes' },
  { words: /\b(lo-?fi|lofi)\b/i, own: /lo-?fi/i, search: 'lofi beats' },
  { words: /\b(semangat|hype|energ\w*|upbeat|olahraga|workout|gym|nge-?gas|pump)\b/i, own: /workout|gym|hype|energy|semangat|pump/i, search: 'upbeat energy' },
  { words: /\b(galau|sedih|sad|patah hati|heartbreak|mellow|baper)\b/i, own: /galau|sad|sedih|mellow|heartbreak/i, search: 'lagu galau' },
  { words: /\b(fokus|focus|kerja|work|belajar|study|ngoding|coding|deep work)\b/i, own: /focus|fokus|kerja|work|study|belajar|coding/i, search: 'deep focus' },
  { words: /\b(tidur|sleep|bobo|ngantuk)\b/i, own: /sleep|tidur/i, search: 'sleep' },
  { words: /\b(romantis|romantic|love|cinta|bucin)\b/i, own: /love|romantic|cinta|bucin/i, search: 'love songs' },
  { words: /\b(happy|senang|ceria|seneng|good mood|bahagia)\b/i, own: /happy|good vibes|mood/i, search: 'happy hits' },
  { words: /\b(jazz)\b/i, own: /jazz/i, search: 'jazz' },
  { words: /\b(anime|jpop|j-pop)\b/i, own: /anime|j-?pop/i, search: 'anime hits' },
];
function moodFor(text) { return MOODS.find((m) => m.words.test(String(text || ''))) || null; }
// "lagu yang santai", "some lofi", "musik buat kerja" → just the mood, no specific song.
function isMoodOnly(q) {
  const rest = String(q || '').toLowerCase()
    .replace(/\b(lagu|lagu2|musik|music|song|songs|playlist|yang|yg|buat|untuk|for|some|something|a|the|dong|ya|aja|mood|vibes?|biar|agak|lebih|more|tracks?|puterin|putar|play|mainkan)\b/g, ' ');
  const m = moodFor(q);
  return !!m && !rest.replace(m.words, ' ').replace(new RegExp(m.words.source, 'gi'), ' ').trim();
}

// ---------- Web API helpers ----------
const artists = (t) => (t?.artists || []).map((a) => a.name).join(', ');
const describe = (item) => (item ? (item.type === 'episode' ? `${item.name} (${item.show?.name || 'podcast'})` : `"${item.name}" by ${artists(item)}`) : 'nothing');

async function myPlaylists() {
  const out = [];
  for (let url = '/me/playlists?limit=50'; url && out.length < 200;) {
    const r = await api('GET', url);
    out.push(...(r?.items || []).filter(Boolean));
    url = r?.next || null;
  }
  return out;
}
const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
// Best match among the user's playlists: exact name, then all words contained, then most words shared.
function bestPlaylist(list, name) {
  const want = words(name).filter((w) => !/^(playlist|ku|aku|my|saya|gue|gw|yang|yg|the)$/.test(w));
  if (!want.length) return null;
  const scored = list.map((p) => {
    const have = words(p.name);
    const hits = want.filter((w) => have.some((h) => h === w || (w.length >= 4 && h.startsWith(w)))).length;
    return { p, s: words(p.name).join(' ') === want.join(' ') ? 100 : hits === want.length ? 50 + hits : hits };
  }).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);
  return scored[0]?.p || null;
}

async function search(q, type, limit = 5) {
  const r = await api('GET', `/search?${new URLSearchParams({ q, type, limit: String(limit) })}`);
  return (r?.[`${type}s`]?.items || []).filter(Boolean);
}

// Finds what to play: { uri | uris, label, kind }.
async function resolve(query, type) {
  const q = String(query || '').trim();
  const mood = moodFor(q);
  const t = type || (isMoodOnly(q) ? 'mood' : 'any');
  if (t === 'my_playlist' || t === 'mood') {
    const mine = await myPlaylists().catch(() => []);
    const own = t === 'mood' && mood ? mine.find((p) => mood.own.test(p.name)) : bestPlaylist(mine, q);
    if (own) return { uri: own.uri, label: `your playlist "${own.name}"`, kind: 'playlist' };
    if (t === 'my_playlist') {
      const names = mine.slice(0, 15).map((p) => p.name).join(', ');
      throw Object.assign(new Error(`No playlist of the user's matches "${q}".${names ? ` Their playlists: ${names}.` : ''}`), { code: 'not-found' });
    }
    const pl = (await search(mood ? mood.search : q, 'playlist', 5))[0];
    if (pl) return { uri: pl.uri, label: `the playlist "${pl.name}"`, kind: 'playlist' };
  }
  if (t === 'playlist') {
    const pl = (await search(q, 'playlist', 5))[0];
    if (pl) return { uri: pl.uri, label: `the playlist "${pl.name}"`, kind: 'playlist' };
  }
  const tracks = await search(q, 'track', 5);
  if (!tracks.length) throw Object.assign(new Error(`Nothing on Spotify for "${q}".`), { code: 'not-found' });
  // The song asked for, then a few close matches so the music doesn't stop after one track.
  return { uris: tracks.map((x) => x.uri), uri: tracks[0].uri, label: describe(tracks[0]), kind: 'track' };
}

// Playback state, or null when nothing is playing anywhere.
const playback = () => api('GET', '/me/player?additional_types=episode');

// A device to play on: the active one, else the desktop app on this PC (started if needed).
async function device() {
  const list = (await api('GET', '/me/player/devices'))?.devices || [];
  const host = require('os').hostname().toLowerCase();
  const pick = (l) => l.find((d) => d.is_active) || l.find((d) => d.type === 'Computer' && d.name.toLowerCase() === host)
    || l.find((d) => d.type === 'Computer') || l[0];
  if (list.length) return pick(list);
  openUri('spotify:');
  for (let i = 0; i < 12; i++) {
    await sleep(1500);
    const l = (await api('GET', '/me/player/devices'))?.devices || [];
    if (l.length) return pick(l);
  }
  return null;
}

// Runs a player command; when no device is active, wakes the desktop app and retries on it.
async function withDevice(fn) {
  try { return await fn(''); } catch (err) {
    if (err.code !== 'no-device' && err.status !== 404) throw err;
    const d = await device();
    if (!d) throw Object.assign(new Error('Spotify isn\'t open on any device, and the desktop app didn\'t start.'), { code: 'no-device' });
    if (!d.is_active) { await api('PUT', '/me/player', { device_ids: [d.id], play: false }).catch(() => {}); await sleep(800); }
    return fn(`?device_id=${encodeURIComponent(d.id)}`);
  }
}

// ---------- public actions (each returns a line for the tool result) ----------
let lastPicked = { uri: '', at: 0 };

async function nowPlaying() {
  if (isConnected()) {
    try {
      const p = await playback();
      if (!p?.item) return 'Nothing is playing on Spotify right now.';
      const pos = Math.round((p.progress_ms || 0) / 1000), len = Math.round((p.item.duration_ms || 0) / 1000);
      const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      return `${p.is_playing ? 'Now playing' : 'Paused'} on Spotify: ${describe(p.item)}${p.item.album?.name ? `, from the album "${p.item.album.name}"` : ''} (${mmss(pos)}/${mmss(len)})${p.device?.name ? ` on ${p.device.name}` : ''}.`;
    } catch (err) { if (err.code !== 'not-connected') throw err; }
  }
  const title = await windowTitle();
  if (!title) return 'Spotify isn\'t running.' + fallbackNote('off');
  if (/^spotify( free| premium)?$/i.test(title)) return 'Spotify is open but paused (nothing playing).' + fallbackNote('off');
  const [artist, ...song] = title.split(' - ');
  return `Spotify is playing "${song.join(' - ') || title}"${song.length ? ` by ${artist}` : ''} (read from the Spotify window).` + fallbackNote('off');
}

async function play(query, type) {
  const q = String(query || '').trim().slice(0, 200);
  if (!isConnected()) {
    if (!q) { await mediaKey('play_pause'); return 'Pressed play.' + fallbackNote('off'); }
    openUri(`spotify:search:${encodeURIComponent(q)}`);
    return `Opened a Spotify search for "${q}" in the app; the user has to pick and press play there.` + fallbackNote('off');
  }
  if (!q) return resume();
  let r;
  try { r = await resolve(q, type); } catch (err) {
    if (err.code === 'not-found') return err.message;
    throw err;
  }
  try {
    await withDevice((dev) => api('PUT', `/me/player/play${dev}`, r.kind === 'playlist' ? { context_uri: r.uri } : { uris: r.uris.slice(0, 5) }));
    if (r.kind === 'playlist') await withDevice((dev) => api('PUT', `/me/player/shuffle?state=true${dev ? `&${dev.slice(1)}` : ''}`)).catch(() => {});
  } catch (err) {
    if (err.code !== 'premium') throw err;
    openUri(r.uri);
    return `Opened ${r.label} in the Spotify app; the user has to press play there.` + fallbackNote('premium');
  }
  lastPicked = { uri: r.uri, at: Date.now() };
  // Say what actually came on (shuffle picks the first song of a playlist).
  await sleep(1200);
  const p = await playback().catch(() => null);
  const now = p?.item ? ` First song: ${describe(p.item)}.` : '';
  return `Playing ${r.label} on Spotify.${now}`;
}

async function control(action) {
  const cmd = {
    pause: ['PUT', '/me/player/pause', 'play_pause', 'Paused Spotify.'],
    resume: ['PUT', '/me/player/play', 'play_pause', 'Resumed Spotify.'],
    next: ['POST', '/me/player/next', 'next', 'Skipped to the next song.'],
    previous: ['POST', '/me/player/previous', 'previous', 'Went back to the previous song.'],
    restart: ['PUT', '/me/player/seek?position_ms=0', 'previous', 'Restarted the song from the beginning.'],
  }[action];
  if (!cmd) return `Unknown Spotify action ${action}.`;
  const [method, url, key, done] = cmd;
  if (isConnected()) {
    try {
      if (action === 'pause' || action === 'resume') {
        const p = await playback().catch(() => null);
        if (p && p.is_playing === (action === 'resume')) return action === 'pause' ? 'Spotify was already paused.' : 'Spotify is already playing.';
      }
      const send = () => withDevice((dev) => api(method, url + (dev ? (url.includes('?') ? `&${dev.slice(1)}` : dev) : '')));
      try { await send(); } catch (err) {
        // "Restriction violated": the app is stuck in a paused session (seen after it sat idle). Handing
        // playback to the device again with play: true wakes it; then the command can go through.
        if (err.status !== 403 || !/restriction/i.test(err.message)) throw err;
        const d = await device();
        if (!d) throw err;
        await api('PUT', '/me/player', { device_ids: [d.id], play: true });
        await sleep(800);
        if (action !== 'resume') await send();
      }
      if (action === 'next' || action === 'previous') {
        await sleep(900);
        const p = await playback().catch(() => null);
        if (p?.item) return `${done} Now playing ${describe(p.item)}.`;
      }
      return done;
    } catch (err) {
      if (err.code !== 'premium' && err.code !== 'not-connected') throw err;
      await mediaKey(key, action === 'previous' ? 2 : 1); // once restarts the song, twice goes back
      return `${done} (media keys)` + fallbackNote(err.code === 'premium' ? 'premium' : 'off');
    }
  }
  await mediaKey(key, action === 'previous' ? 2 : 1);
  return `${done} (media keys)` + fallbackNote('off');
}
const resume = () => control('resume');

// percent: absolute 0-100; change: 'up' | 'down' (±15) | 'mute'.
async function volume({ percent, change } = {}) {
  if (isConnected()) {
    try {
      const p = await playback();
      if (p?.device && p.device.supports_volume !== false) {
        const cur = p.device.volume_percent ?? 50;
        let v = Number.isFinite(Number(percent)) && percent !== '' && percent != null ? Number(percent)
          : change === 'up' ? cur + 15 : change === 'mute' ? 0 : cur - 15;
        v = Math.round(Math.min(100, Math.max(0, v)));
        await api('PUT', `/me/player/volume?volume_percent=${v}&device_id=${encodeURIComponent(p.device.id)}`);
        return `Spotify volume ${cur}% → ${v}%.`;
      }
    } catch (err) { if (err.code !== 'premium' && err.code !== 'not-connected') throw err; }
  }
  const up = change === 'up' || (percent != null && Number(percent) >= 60);
  await mediaKey(up ? 'volume_up' : 'volume_down', 5);
  return `Turned the Windows volume ${up ? 'up' : 'down'} a bit (media keys).` + fallbackNote(isConnected() ? 'premium' : 'off');
}

async function like() {
  if (!isConnected()) return 'Saving songs needs Spotify connected (Settings → Spotify), so nothing was saved.';
  const p = await playback();
  const item = p?.item;
  if (!item || item.type !== 'track') return 'Nothing (or a podcast) is playing, so there is no song to save.';
  try { await api('PUT', `/me/tracks?ids=${item.id}`); } catch (err) {
    if (![403, 404, 410].includes(err.status)) throw err;
    await api('PUT', `/me/library?uris=${encodeURIComponent(item.uri)}`); // newer library endpoint
  }
  return `Saved ${describe(item)} to the user's Liked Songs.`;
}

// For the "song she picked" comment: was the current song started by her in the last few minutes?
const pickedRecently = (ms = 5 * 60000) => Date.now() - lastPicked.at < ms;

// ---------- tools (merged into actions.js) ----------
const run = (fn) => async (args) => {
  try { return await fn(args || {}); } catch (err) {
    if (err.code === 'premium') return 'Spotify said this needs Premium.' + fallbackNote('premium');
    if (err.code === 'no-device') return `Failed: ${err.message}`;
    return `Failed: Spotify ${err.message}`;
  }
};
const tools = {
  spotify_now_playing: {
    description: 'What song is playing on Spotify right now. Use for "lagu apa ini?", "what song is this", "ini lagu siapa".',
    params: {},
    run: run(() => nowPlaying()),
  },
  spotify_play: {
    description: 'Play music on Spotify. query = a song/artist ("bohemian rhapsody", "lagu tulus"), a mood ("santai", "lofi", "semangat", "galau", "fokus"), or a playlist name. '
      + 'type: track = a specific song or artist, playlist = a public playlist, my_playlist = one of the user\'s own playlists ("playlist kerja", "playlist aku yang gym"), mood = music for a feeling. Leave query empty to just resume.',
    params: {
      query: { type: 'string', description: 'What to play, in the user\'s words (without "puterin"/"play")' },
      type: { type: 'string', enum: ['track', 'playlist', 'my_playlist', 'mood'], description: 'Leave out to guess' },
    },
    optional: ['type'], required: ['query'],
    run: run(({ query, type }) => play(query, type)),
  },
  spotify_control: {
    description: 'Spotify playback: pause, resume, next (skip), previous ("ulang yang tadi", the song before), restart (play this song again from the start).',
    params: { action: { type: 'string', enum: ['pause', 'resume', 'next', 'previous', 'restart'] } },
    run: run(({ action }) => control(action)),
  },
  spotify_volume: {
    description: 'Spotify volume: "kecilin volume" = down, "gedein" = up, or an exact percent ("volume 30").',
    params: {
      change: { type: 'string', enum: ['up', 'down', 'mute'], description: 'Relative change' },
      percent: { type: 'integer', description: 'Exact volume 0-100 instead of change' },
    },
    optional: ['change', 'percent'], required: [],
    run: run((a) => volume(a)),
  },
  spotify_like: {
    description: 'Save the song playing on Spotify to the user\'s Liked Songs ("simpan lagu ini", "like lagu ini", "save this song").',
    params: {},
    run: run(() => like()),
  },
};

// Quick commands that need no AI: the short, unambiguous music phrases.
function quickCommand(text) {
  const t = String(text || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(tolong|please|pls|coba|eh|hana|ren)\s+/, '').replace(/\s+(dong|deh|ya|yah|please|pls|aja|plis)$/, '');
  const music = '(?:lagu(?:nya)?|musik(?:nya)?|music|song|the song|spotify(?:nya)?)';
  if (new RegExp(`^(?:skip|next|lewati|ganti lagu|skip lagu(?:nya)?|next song|lagu (?:selanjutnya|berikutnya)|skip this song|skip(?: this)? ${music})$`).test(t)) return { name: 'spotify_control', args: { action: 'next' } };
  if (new RegExp(`^(?:lagu apa ini|ini lagu apa|lagu apa nih|ini lagu siapa|lagu siapa ini|what song is this|what s playing|whats playing|what is playing|now playing|judul lagunya apa)$`).test(t)) return { name: 'spotify_now_playing', args: {} };
  if (new RegExp(`^(?:pause|stop|jeda|matiin|matikan|berhentiin) ${music}$|^pause$|^(?:pause|stop) the music$`).test(t)) return { name: 'spotify_control', args: { action: 'pause' } };
  if (new RegExp(`^(?:lanjutin|lanjut(?:kan)?|resume|terusin|play) ${music}$|^resume$`).test(t)) return { name: 'spotify_control', args: { action: 'resume' } };
  if (/^(?:kecilin|kecilkan|pelanin|pelankan|turunin|turunkan|turn down|lower)(?: (?:the|dikit))? (?:volume(?:nya)?|suara(?:nya)?)(?: dikit)?$|^volume (?:down|turun)$/.test(t)) return { name: 'spotify_volume', args: { change: 'down' } };
  if (/^(?:gedein|besarin|besarkan|kerasin|keraskan|naikin|naikkan|turn up|raise)(?: (?:the|dikit))? (?:volume(?:nya)?|suara(?:nya)?)(?: dikit)?$|^volume (?:up|naik)$/.test(t)) return { name: 'spotify_volume', args: { change: 'up' } };
  if (new RegExp(`^(?:simpan|simpen|save|like|suka) (?:${music} )?(?:ini|this)(?: ${music})?$|^(?:like|save) this$`).test(t)) return { name: 'spotify_like', args: {} };
  if (new RegExp(`^(?:ulang(?:in)?|ulangi|replay) (?:${music} )?(?:yang tadi|tadi|sebelumnya)$|^(?:previous|prev) ${music}$|^lagu sebelumnya$`).test(t)) return { name: 'spotify_control', args: { action: 'previous' } };
  return null;
}

module.exports = {
  init, getState, isConnected, isPremium, connect, disconnect, cancelLogin,
  nowPlaying, play, control, volume, like, pickedRecently, moodFor, isMoodOnly, bestPlaylist, quickCommand,
  tools, REDIRECT, SCOPES,
};
