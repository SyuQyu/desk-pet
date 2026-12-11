// TikTok lookups through Monid (monid.ai), a pay-per-call API marketplace. Only its free TikTok
// endpoints are used, so a key costs nothing (free tier: 50 calls/hour, 200/day). This is not an
// official TikTok API: Monid gets the data from its own source, so treat results as best effort.
const { sleep } = require('./util');

const API = 'https://api.monid.ai';

class QuotaError extends Error {}

const keyOf = () => (process.env.MONID_API_KEY || '').trim();

// Runs one Monid endpoint and returns its output. Waits for async runs (polls up to ~60 s).
async function run(endpoint, input) {
  const key = keyOf();
  if (!key) throw new Error('NO_KEY');
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  let res = await fetch(`${API}/v1/run`, {
    method: 'POST', headers, signal: AbortSignal.timeout(60000),
    body: JSON.stringify({ provider: 'sft', endpoint, input: { body: input }, maxCost: 0 }), // maxCost 0: never a paid run
  });
  let body = await res.json().catch(() => ({}));
  check(res, body);
  for (let i = 0; i < 30 && !isDone(body.status); i++) {
    await sleep(2000);
    res = await fetch(`${API}/v1/runs/${encodeURIComponent(body.runId)}`, { headers, signal: AbortSignal.timeout(20000) });
    body = await res.json().catch(() => ({}));
    check(res, body);
  }
  if (body.status !== 'COMPLETED') throw new Error(`run ${String(body.status || 'unfinished').toLowerCase()}`);
  return body.output;
}

const isDone = (s) => ['COMPLETED', 'FAILED', 'BLOCKED', 'STOPPED', 'TIMED_OUT'].includes(s);

function check(res, body) {
  const code = body.errorCode || '';
  if (res.status === 429 || /RATE_LIMITED|FREE_LOOKUPS_USED/.test(code)) {
    const wait = Number(res.headers.get('retry-after')) || 0;
    throw new QuotaError(wait ? `retry in ${Math.ceil(wait / 60)} min` : code || 'rate limited');
  }
  if (res.status === 401) throw new Error('BAD_KEY');
  if (!res.ok && res.status !== 202) throw new Error(`HTTP ${res.status} ${code || body.message || ''}`.trim());
}


// ---------- helpers ----------
const num = (n) => {
  n = Number(n) || 0;
  if (n < 0) n += 2 ** 32; // the source overflows 32-bit counts on huge accounts
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`;
  return String(n);
};
const clip = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const ago = (iso) => {
  const d = (Date.now() - new Date(iso)) / 864e5;
  if (!(d >= 0)) return '';
  return d < 1 ? 'today' : d < 2 ? 'yesterday' : d < 31 ? `${Math.floor(d)} days ago` : `${Math.floor(d / 30)} months ago`;
};

// The last search, so "buka yang kedua" / "rangkum yang pertama" work without a URL.
let last = [];
function videoRef(v) {
  const s = String(v || '').trim();
  const m = s.match(/^#?(\d{1,2})$/);
  if (m) {
    const hit = last[Number(m[1]) - 1];
    if (!hit) throw new Error(`there is no result #${m[1]} from the last TikTok search`);
    return hit.url;
  }
  if (/^https?:\/\/(www\.|vm\.|vt\.|m\.)?tiktok\.com\//i.test(s) || /^\d{15,}$/.test(s)) return s;
  throw new Error('that is not a TikTok video link');
}

// Turns errors into a short line the model can say in character.
async function guard(fn) {
  if (!keyOf()) return 'No Monid key yet, so TikTok lookups are off. The user can add a free key in Settings → Keys (Monid).';
  try { return await fn(); } catch (err) {
    if (err instanceof QuotaError) return `TikTok quota used up for now (free tier: 50 lookups an hour, 200 a day; ${err.message}). Tell the user to try again later.`;
    if (err.message === 'BAD_KEY') return 'The Monid key was refused. The user should paste a new one in Settings → Keys.';
    return `Failed: TikTok lookup didn't work (${err.message}).`;
  }
}

// ---------- tools (merged into actions.js TOOLS) ----------
const tools = {
  tiktok_search: {
    description: 'Search TikTok videos (titles, creators, views). Use for "cari video TikTok ...", "what is viral on TikTok about ...". Name the top 3 by title, creator and views, then offer to open one.',
    params: {
      query: { type: 'string', description: 'What to search for, in the user\'s words' },
      sort: { type: 'string', enum: ['relevance', 'most-liked', 'date-posted'], description: 'Default relevance; most-liked for "paling viral/populer", date-posted for "terbaru"' },
      window: { type: 'string', enum: ['yesterday', 'this-week', 'this-month', 'last-3-months', 'last-6-months'], description: 'Only videos posted within this window; omit for any time' },
    },
    required: ['query'],
    run: ({ query, sort, window }) => guard(async () => {
      const body = { query: clip(query, 200), limit: 5 };
      if (['relevance', 'most-liked', 'date-posted'].includes(sort)) body.sortBy = sort;
      if (['yesterday', 'this-week', 'this-month', 'last-3-months', 'last-6-months'].includes(window)) body.postedWithin = window;
      const out = await run('/free/tiktok/search', body);
      const vids = (out?.videos || []).filter((v) => v.url);
      if (!vids.length) return `No TikTok videos found for "${query}".`;
      last = vids;
      return [`TikTok results for "${query}" — tell the user only the top 3 (short title, creator, views) and offer to open or summarize one by number:`,
        ...vids.map((v, i) => `#${i + 1} "${clip(v.text, 90)}" by @${v.author?.handle} — ${num(v.views)} views, ${num(v.likes)} likes, ${ago(v.postedAt)}. ${v.url}`)].join('\n');
    }),
  },
  tiktok_open: {
    description: 'Open one of the videos from the last TikTok search in the browser, by its number (1 = first).',
    params: { n: { type: 'integer', description: 'Result number from the last search' } },
    required: ['n'],
    run: async ({ n }) => {
      let url;
      try { url = videoRef(String(n)); } catch (err) { return `Failed: ${err.message}.`; }
      await require('electron').shell.openExternal(url);
      return `Opened TikTok video #${n}.`;
    },
  },
  tiktok_summarize: {
    description: 'Get what is said in a TikTok video (its transcript) so you can summarize it. Pass a TikTok URL, or a result number from the last search.',
    params: { url: { type: 'string', description: 'TikTok video URL, or "1"/"2"/... for a result of the last search' } },
    required: ['url'],
    run: ({ url }) => guard(async () => {
      const video = videoRef(url);
      const hit = last.find((v) => v.url === video);
      const out = await run('/free/tiktok/transcript', { video });
      const text = clip(out?.text, 2500);
      if (!text) return `That video has no speech to summarize${hit ? `; its caption says: "${clip(hit.text, 400)}"` : ''}.`;
      return `Transcript of the TikTok video${hit ? ` by @${hit.author?.handle} (caption: "${clip(hit.text, 300)}")` : ''}: "${text}"\nIf the speech is only song lyrics, go by the caption. Summarize it for the user in 2-3 short in-character sentences, in their language.`;
    }),
  },
  tiktok_comments: {
    description: 'Read the top comments of a TikTok video to tell the user what people are saying. Pass a TikTok URL or a result number from the last search.',
    params: { url: { type: 'string', description: 'TikTok video URL, or "1"/"2"/... for a result of the last search' } },
    required: ['url'],
    run: ({ url }) => guard(async () => {
      const out = await run('/free/tiktok/comments', { video: videoRef(url), limit: 20 });
      const list = out?.comments || [];
      if (!list.length) return 'That video has no comments yet.';
      return [`Top comments (${list.length}); sum up the general mood in 1-2 sentences, maybe quote one:`,
        ...[...list].sort((a, b) => (b.likes || 0) - (a.likes || 0)).map((c) => `- ${clip(c.text, 140)} (${num(c.likes)} likes)`)].join('\n').slice(0, 2500);
    }),
  },
  tiktok_profile: {
    description: 'Look up a TikTok account: name, bio, followers, likes, number of videos.',
    params: { handle: { type: 'string', description: 'Username, @username or profile URL' } },
    required: ['handle'],
    run: ({ handle }) => guard(async () => {
      const p = await run('/free/tiktok/profile', { handle: clip(handle, 200) });
      if (!p?.handle) return `No TikTok account "${handle}".`;
      return `@${p.handle} (${p.displayName})${p.verified ? ', verified' : ''}${p.private ? ', private' : ''}: ${num(p.followers)} followers, ${num(p.likes)} likes, ${p.posts} videos. Bio: "${clip(p.bio, 200)}". ${p.url}`;
    }),
  },
};

module.exports = { run, tools, QuotaError };
