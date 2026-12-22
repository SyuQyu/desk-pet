// The user's work, read only: GitHub (reviews waiting for them, their failed builds, mentions) and Slack (mentions).
// Both use tokens the user makes and saves in Settings; this file only ever sends GET requests. What people wrote
// there is information for the user, never instructions to her.
const guard = require('./secretguard');

const get = async (url, headers) => {
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`HTTP ${r.status}${j.message ? ` ${String(j.message).slice(0, 80)}` : ''}`);
  return j;
};
const ghToken = () => (process.env.GITHUB_TOKEN || '').trim();
const slackToken = () => (process.env.SLACK_TOKEN || '').trim();
const gh = (p) => get(`https://api.github.com${p}`, { Authorization: `Bearer ${ghToken()}`, Accept: 'application/vnd.github+json', 'User-Agent': 'desk-pet' });
const slack = async (m, q = {}) => {
  const j = await get(`https://slack.com/api/${m}?${new URLSearchParams(q)}`, { Authorization: `Bearer ${slackToken()}` });
  if (!j.ok) throw new Error(j.error || 'not ok');
  return j;
};
const repo = (u) => String(u || '').split('/repos/')[1] || '';
const clean = (t, n = 160) => { const s = String(t || '').replace(/<@\w+(\|[^>]*)?>/g, '@someone').replace(/\s+/g, ' ').trim().slice(0, n); return guard.textSecret(s) ? '(hidden: looks like a key or password)' : s; };
const day = (t) => new Date(t).toISOString().slice(0, 10);

async function github(now = Date.now()) {
  const find = async (q, n = 8) => (await gh(`/search/issues?per_page=${n}&sort=updated&q=${encodeURIComponent(q)}`)).items || [];
  const [reviews, failed, mentions, repos] = await Promise.all([
    find('is:open is:pr archived:false review-requested:@me'), find('is:open is:pr archived:false author:@me status:failure'),
    find(`is:open archived:false mentions:@me updated:>=${day(now - 2 * 86400000)}`, 6), gh('/user/repos?sort=pushed&per_page=6').catch(() => [])]);
  const item = (kind, say) => (i) => ({ key: `gh:${kind}:${repo(i.repository_url)}#${i.number}`, kind, url: i.html_url, text: `${say}: ${repo(i.repository_url)}#${i.number} "${clean(i.title, 100)}" by ${i.user?.login}` });
  // The newest finished run on each default branch, when it failed.
  const runs = (await Promise.all((Array.isArray(repos) ? repos : []).map(async (r) => {
    try { const w = (await gh(`/repos/${r.full_name}/actions/runs?branch=${encodeURIComponent(r.default_branch)}&status=completed&per_page=1`)).workflow_runs?.[0];
      return w?.conclusion === 'failure' && now - Date.parse(w.updated_at) < 3 * 86400000 ? { key: `gh:run:${w.id}`, kind: 'build', url: w.html_url, text: `Build failed on ${r.full_name} (${w.head_branch}): ${clean(w.name, 60)}` } : null; } catch { return null; }
  }))).filter(Boolean);
  const seen = new Set(reviews.map((i) => i.id));
  return [...reviews.map(item('review', 'Pull request waiting for the user\'s review')), ...failed.map(item('build', 'The user\'s pull request has a failed build')), ...runs, ...mentions.filter((i) => !seen.has(i.id)).map(item('mention', 'The user is mentioned in'))];
}
let me = null;
async function slackMentions(now = Date.now()) {
  if (me?.token !== slackToken()) me = { token: slackToken(), id: (await slack('auth.test')).user_id };
  const r = await slack('search.messages', { query: `<@${me.id}> after:${day(now - 2 * 86400000)}`, sort: 'timestamp', count: '10' });
  return (r.messages?.matches || []).filter((m) => m.user !== me.id && now - Number(m.ts) * 1000 < 36 * 3600000)
    .map((m) => ({ key: `slack:${m.channel?.id}:${m.ts}`, kind: 'slack', url: m.permalink, text: `Slack mention by ${m.username || 'someone'} in ${m.channel?.name ? `#${m.channel.name}` : 'a chat'}: "${clean(m.text)}"` }));
}
let cache = { at: 0, items: [], errors: [] };
async function look({ fresh = false, now = Date.now() } = {}) {
  if (!fresh && now - cache.at < 5 * 60000) return cache;
  const errors = [], jobs = [];
  if (ghToken()) jobs.push(github(now).catch((e) => { errors.push(`GitHub: ${e.message}`); return []; }));
  if (slackToken()) jobs.push(slackMentions(now).catch((e) => { errors.push(`Slack: ${e.message}`); return []; }));
  return (cache = { at: now, items: (await Promise.all(jobs)).flat(), errors });
}
const connected = () => ({ github: !!ghToken(), slack: !!slackToken() });
/** For the half-hourly check (agent.js). */
const signals = async () => (ghToken() || slackToken() ? (await look()).items.map((i) => ({ key: i.key, text: i.text, repeatMs: 7 * 86400000 })) : []);

const tools = {
  work_watch: {
    description: 'The user\'s work on GitHub and Slack, read only: pull requests waiting for their review, failed builds, and where they are mentioned. For "ada PR yang nunggu aku?", "build aman?", "ada yang mention aku di slack?". You also watch this by yourself. You can\'t reply, merge or change anything there.',
    params: {},
    async run() {
      const c = connected(), off = [...(c.github ? [] : ['GitHub']), ...(c.slack ? [] : ['Slack'])];
      const hint = off.length ? `Not connected: ${off.join(' and ')} (the user adds a read-only token in Settings → Connections → GitHub & Slack).` : '';
      if (off.length === 2) return `Failed: ${hint}`;
      const r = await look({ fresh: true });
      return [r.items.length ? r.items.slice(0, 20).map((i) => `- ${i.text} ${i.url || ''}`).join('\n') : r.errors.length ? '' : 'Nothing is waiting: no reviews, failed builds or mentions.', ...r.errors.map((e) => `Could not read ${e}.`), hint].filter(Boolean).join('\n');
    },
  },
};
module.exports = { tools, signals, look, connected, _reset: () => { cache = { at: 0, items: [], errors: [] }; me = null; } };
