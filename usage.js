// Usage — every OpenRouter call goes through here, so what Hana's AI costs is known and capped.
// Each call's model, tokens and cost land in USER_DIR/data/usage/<YYYY-MM-DD>.json, grouped by feature
// (chat, tools, memory, whatsapp, briefing, screen, tiktok, clipboard). Cost comes from OpenRouter itself
// (usage.cost, asked for with usage: { include: true }); when a reply has no cost, it is price × tokens
// from OpenRouter's /api/v1/models list (cached once a day), marked est: true.
//
// Daily cap (config.cost.dailyCap, USD, 0 = none): at 80% she mentions it once; past it chat moves to
// config.cost.cheapModel and the optional paid features (memory extraction, WhatsApp drafts, screen
// look) pause until local midnight.
const fs = require('fs');
const path = require('path');
const { dateKey } = require('./util');

const API = 'https://openrouter.ai/api/v1';
const FEATURES = ['chat', 'tools', 'smart', 'memory', 'whatsapp', 'briefing', 'screen', 'tiktok', 'clipboard', 'jobs'];
const OPTIONAL = new Set(['memory', 'whatsapp', 'screen', 'jobs']); // paused past the cap
const DEFAULT_CAP = 0.5;
const DEFAULT_CHEAP = 'google/gemini-2.5-flash-lite'; // $0.10 / $0.40 per M tokens (Dec 2026), vs $1 / $3 for Hermes 4 405B
const MAX_CALLS_KEPT = 400; // per day file; totals keep counting past it

let dir = null, getConfig = () => ({}), day = null;
let prices = null; // { fetched: 'YYYY-MM-DD', models: { id: { prompt, completion, request } } }

function init(opts) {
  dir = path.join(opts.userDir, 'data', 'usage');
  getConfig = opts.getConfig || getConfig;
}

const dayFile = (key) => path.join(dir, `${key}.json`);
const blank = (key) => ({ date: key, cost: 0, calls: 0, prompt: 0, completion: 0, features: {}, models: {}, log: [], notice: {} });

function readDay(key) {
  try { return { ...blank(key), ...JSON.parse(fs.readFileSync(dayFile(key), 'utf8')) }; } catch { return blank(key); }
}
function today() {
  const key = dateKey();
  if (!day || day.date !== key) day = readDay(key);
  return day;
}
function saveDay() {
  if (!dir || !day) return;
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dayFile(day.date), JSON.stringify(day, null, 1)); }
  catch (err) { console.error('[usage] save', err.message); }
}

// ---------- settings ----------
function settings() {
  const c = getConfig()?.cost || {};
  const cap = Number(c.dailyCap);
  return { dailyCap: Number.isFinite(cap) && cap >= 0 ? cap : DEFAULT_CAP, cheapModel: String(c.cheapModel || DEFAULT_CHEAP) };
}
const spentToday = () => today().cost;
const featureCalls = (f) => today().features[f]?.calls || 0;
function overCap() { const { dailyCap } = settings(); return dailyCap > 0 && spentToday() >= dailyCap; }
// false for the optional paid features while over the cap; the caller says why it skipped.
function allows(feature) { return !(OPTIONAL.has(feature) && overCap()); }
// The chat model to use right now: the cheap one past the cap.
function chatModel(normal) { return overCap() ? settings().cheapModel : normal; }

// One line for the system prompt, once per day per level: '80' when 80% is crossed, 'cap' past it.
function takeNotice() {
  const { dailyCap } = settings();
  if (!(dailyCap > 0)) return null;
  const d = today();
  const spent = d.cost;
  const money = (v) => (v > 0 && v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`);
  if (spent >= dailyCap && !d.notice.cap) {
    d.notice.cap = true; d.notice['80'] = true; saveDay();
    return `IMPORTANT for your next reply: first tell the user, in character and in their language, that today's AI budget is used up (${money(spent)} of the ${money(dailyCap)} daily cap), so until midnight you run on a cheaper brain and memory notes, WhatsApp reply drafts and screen looks are paused. Then answer their message. You may use up to 4 sentences this time.`;
  }
  if (spent >= dailyCap * 0.8 && spent < dailyCap && !d.notice['80']) {
    d.notice['80'] = true; saveDay();
    return `IMPORTANT for your next reply: also tell the user, briefly, in character and in their language, that today's AI spending is already ${money(spent)} of the ${money(dailyCap)} daily cap (over 80%). Then answer their message. You may use up to 3 sentences this time.`;
  }
  return null;
}

// ---------- prices (fallback when a reply carries no cost) ----------
const PRICE_FILE = () => path.join(dir, 'prices.json');
async function priceOf(model) {
  const key = dateKey();
  if (!prices) { try { prices = JSON.parse(fs.readFileSync(PRICE_FILE(), 'utf8')); } catch { prices = null; } }
  if (!prices || prices.fetched !== key) {
    try {
      const res = await fetch(`${API}/models`, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const models = {};
      for (const m of (await res.json()).data || []) {
        const p = m.pricing || {};
        models[m.id] = { prompt: Number(p.prompt) || 0, completion: Number(p.completion) || 0, request: Number(p.request) || 0 };
      }
      prices = { fetched: key, models };
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(PRICE_FILE(), JSON.stringify(prices));
    } catch (err) { console.error('[usage] prices', err.message); }
  }
  return prices?.models?.[model] || null;
}

// ---------- recording ----------
// usage = OpenRouter's usage object ({ prompt_tokens, completion_tokens, cost }), or a guess
// { prompt_tokens, completion_tokens } when the reply was cut off before it came.
async function record(feature, model, u = {}, extra = {}) {
  if (!dir) return;
  const f = FEATURES.includes(feature) ? feature : 'chat';
  const prompt = Number(u.prompt_tokens) || 0, completion = Number(u.completion_tokens) || 0;
  let cost = Number(u.cost), est = false;
  if (!Number.isFinite(cost) || u.cost == null) {
    const p = await priceOf(model);
    cost = p ? prompt * p.prompt + completion * p.completion + p.request : 0;
    est = true;
  }
  const d = today();
  const add = (o) => { o.calls = (o.calls || 0) + 1; o.prompt = (o.prompt || 0) + prompt; o.completion = (o.completion || 0) + completion; o.cost = (o.cost || 0) + cost; };
  add(d);
  add(d.features[f] = d.features[f] || {});
  add(d.models[model] = d.models[model] || {});
  d.log.push({ t: new Date().toISOString(), feature: f, model, prompt, completion, cost: Number(cost.toFixed(8)), ...(est ? { est: true } : {}), ...(extra.id ? { id: extra.id } : {}) });
  if (d.log.length > MAX_CALLS_KEPT) d.log.splice(0, d.log.length - MAX_CALLS_KEPT);
  saveDay();
  console.log('[usage]', f, model, `${prompt}+${completion} tok`, `$${cost.toFixed(6)}${est ? ' (est)' : ''}`, `today $${d.cost.toFixed(4)}`);
}

// Chats, mail and WhatsApp messages go through here: only companies that don't keep them to train on may answer.
const PRIVATE = { data_collection: 'deny' };
const headers = (key) => ({ Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'Desk Pet' });

// The chat model answers without thinking first: that is where her speed comes from, and the short answer limit would be
// used up by the thinking. A model that can't switch it off says so once; it gets a little thinking and room for it.
const mustThink = new Set();
function quick(body) {
  if (body.reasoning || body.tools || body.model !== getConfig()?.ai?.chatModel) return body;
  if (!mustThink.has(body.model)) return { ...body, reasoning: { enabled: false } };
  return { ...body, reasoning: { effort: 'minimal' }, max_tokens: (body.max_tokens || 220) + 1000 };
}
// Out of credit (402). "In flight" means only that too much is asked for at once: a moment later, with a smaller answer
// reserved, it goes through. lowAt: when it last happened, so she can say why she can't do something.
let lowAt = 0;
const outOfCredit = () => Date.now() - lowAt < 10 * 60000;
async function post(body, key, signal) {
  const res = await post1(body, key, signal);
  if (res.status !== 402) { if (res.ok) lowAt = 0; return res; }
  const why = await res.text();
  if (/in.?flight/i.test(why)) {
    await new Promise((r) => setTimeout(r, 1200));
    const again = await post1({ ...body, max_tokens: Math.min(body.max_tokens || 800, 800) }, key, signal);
    if (again.status !== 402) return again;
  }
  lowAt = Date.now();
  return new Response(why, { status: 402 });
}
/** What is left on the OpenRouter account in dollars, or null when it can't be read. */
async function balance(key) {
  try {
    const res = await fetch(`${API}/credits`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) });
    const d = (await res.json()).data;
    return res.ok && Number.isFinite(d?.total_credits) ? d.total_credits - d.total_usage : null;
  } catch { return null; }
}
async function post1(body, key, signal) {
  const send = () => fetch(`${API}/chat/completions`, { method: 'POST', headers: headers(key), body: JSON.stringify({ ...quick(body), provider: { ...PRIVATE, ...body.provider }, usage: { include: true } }), signal });
  const res = await send();
  if (res.status !== 400 || quick(body).reasoning?.enabled !== false || body.reasoning) return res;
  const why = await res.text();
  if (!/reasoning/i.test(why)) return new Response(why, { status: 400 });
  mustThink.add(body.model);
  return send();
}

// Plain (non-streamed) chat completion. Returns OpenRouter's JSON; throws on HTTP errors.
async function complete(feature, body, { key, timeout = 45000, signal } = {}) {
  const t = AbortSignal.timeout(timeout);
  const res = await post(body, key, signal ? AbortSignal.any([signal, t]) : t);
  if (!res.ok) throw new Error(`${body.model}: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const json = await res.json();
  await record(feature, json.model || body.model, json.usage || {}, { id: json.id });
  return json;
}

// Streamed completion: returns the fetch Response. The caller reads the SSE and hands every parsed
// chunk to tracker.chunk(j), then calls tracker.done(text) once (also after an abort or error):
// the final chunk carries usage; without it the cost is guessed from the text length.
async function stream(feature, body, { key, signal, timeout = 45000 } = {}) {
  const t = AbortSignal.timeout(timeout);
  const res = await post({ ...body, stream: true }, key, signal ? AbortSignal.any([signal, t]) : t);
  let usage = null, id = null, model = body.model, finished = false;
  const promptChars = JSON.stringify(body.messages || '').length;
  const tracker = {
    chunk(j) { if (j.usage) usage = j.usage; if (j.id) id = j.id; if (j.model) model = j.model; },
    done(text = '') {
      if (finished || !res.ok) return;
      finished = true;
      record(feature, model, usage || { prompt_tokens: Math.ceil(promptChars / 4), completion_tokens: Math.ceil(String(text).length / 4) }, { id })
        .catch((err) => console.error('[usage]', err.message));
    },
  };
  return { res, tracker };
}

// ---------- reports ----------
function listDays() {
  try { return fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).map((f) => f.slice(0, 10)).sort(); } catch { return []; }
}
// Sum of the days in [from, to] (date keys, inclusive).
function sum(from, to) {
  const out = { cost: 0, calls: 0, prompt: 0, completion: 0, features: {}, days: 0 };
  for (const key of listDays()) {
    if (key < from || key > to) continue;
    const d = key === dateKey() ? today() : readDay(key);
    out.days++;
    for (const k of ['cost', 'calls', 'prompt', 'completion']) out[k] += d[k] || 0;
    for (const [f, v] of Object.entries(d.features || {})) {
      const o = out.features[f] = out.features[f] || { cost: 0, calls: 0, prompt: 0, completion: 0 };
      for (const k of ['cost', 'calls', 'prompt', 'completion']) o[k] += v[k] || 0;
    }
  }
  return out;
}
function ranges(now = new Date()) {
  const t = dateKey(now);
  const mon = new Date(now); mon.setDate(now.getDate() - ((now.getDay() + 6) % 7)); // week starts Monday
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const ago = (n) => { const x = new Date(now); x.setDate(now.getDate() - n); return dateKey(x); };
  return { today: [t, t], yesterday: [ago(1), ago(1)], week: [dateKey(mon), t], last7: [ago(6), t], month: [dateKey(first), t] };
}
function summary() {
  const r = ranges();
  return {
    today: sum(...r.today), week: sum(...r.week), month: sum(...r.month),
    ...settings(), overCap: overCap(), features: FEATURES,
  };
}

// Text for the get_ai_cost tool: the numbers, so the model can say them in character.
function report(period = 'today') {
  const r = ranges();
  const p = r[period] ? period : 'today';
  const s = sum(...r[p]);
  const { dailyCap } = settings();
  const usd = (v) => (v < 0.01 && v > 0 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`);
  const parts = Object.entries(s.features).sort((a, b) => b[1].cost - a[1].cost).map(([f, v]) => `${f} ${usd(v.cost)} (${v.calls} calls)`);
  const label = { today: 'Today', yesterday: 'Yesterday', week: 'This week (since Monday)', last7: 'The last 7 days', month: 'This month' }[p];
  const lines = [`${label}: ${usd(s.cost)} over ${s.calls} AI calls (${s.prompt + s.completion} tokens).`];
  if (parts.length) lines.push(`By feature: ${parts.join(', ')}.`);
  if (dailyCap > 0) lines.push(`Daily cap ${usd(dailyCap)}; spent today ${usd(spentToday())}${overCap() ? ' — over the cap, on the cheaper model until midnight' : ''}.`);
  else lines.push('No daily cap set.');
  lines.push('Amounts are US dollars of OpenRouter credit.');
  return lines.join(' ');
}

// Words for "habis berapa hari ini?", "how much did you cost this week?"
const ASK = /\b(cost|costs|costing|spend|spent|spending|biaya|habis berapa|ngabisin|abis berapa|berapa (duit|uang|dollar|dolar)|tagihan|budget|anggaran|credits?|kredit|pengeluaran)\b/i;
// A question about her own AI spending, not the price of anything else ("how much does a pizza cost").
function isCostQuestion(text) {
  const t = String(text || '');
  if (!ASK.test(t)) return false;
  const her = /\b(kamu|you|hana|ren|ai|openrouter)\b/i.test(t);
  if (!her && (t.length > 60 || /\b(makan|jajan|bensin|parkir|belanja|transport\w*|cicilan|kos|hotel|nginep|tiket|lunch|dinner|food|rent)\b/i.test(t))) return false;
  // The user's own spending (money.js), unless she herself is named.
  if (/\b(pengeluaran\w*|(uang|duit)(ku| aku| gue| gw)|(aku|gue|gw|ku) (udah |dah )?(habis|abis)|buat (makan|jajan|bensin|transport|belanja)\w*|my spending|did i spend|i spent)\b/i.test(t) && !her) return false;
  return /\b(habis berapa|abis berapa|ngabisin|berapa|how much|what did)\b/i.test(t)
    && /\b(kamu|you|hana|ren|ai|openrouter|hari ini|today|minggu|week|bulan|month|kemarin|yesterday)\b/i.test(t);
}
function periodFor(text) {
  const t = String(text || '').toLowerCase();
  if (/\b(kemarin|yesterday)\b/.test(t)) return 'yesterday';
  if (/\b(bulan|month)\b/.test(t)) return 'month';
  if (/\b(7 hari|seminggu terakhir|last 7|past week|last week)\b/.test(t)) return 'last7';
  if (/\b(minggu|week|pekan)\b/.test(t)) return 'week';
  return 'today';
}

module.exports = { spentToday,
  featureCalls, balance, outOfCredit, init, complete, stream, record, allows, overCap, chatModel, takeNotice, settings, summary, report, periodFor, isCostQuestion,
  ASK, FEATURES, DEFAULT_CAP, DEFAULT_CHEAP, dateKey,
};
