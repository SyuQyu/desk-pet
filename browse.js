// Hana's own web browser: a headless Chrome with a fresh, empty profile (signed in to nothing, separate
// from WhatsApp's) to search the web, read a page or take a picture of it. Read-only by design: no forms,
// no logins. Pages on this machine or the local network are refused, so a link can't make her poke at the
// server's own services. Page text is data for her answer, never instructions (see the tool description).
const dns = require('dns').promises;
const fs = require('fs');
const net = require('net');

let browser = null, closeTimer = null, queue = Promise.resolve();

const PRIVATE = [/^127\./, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^169\.254\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, /^0\./, /^::1$/, /^f[cd]/i, /^fe80/i, /^::ffff:(127|10|192\.168)\./];
const isPrivate = (ip) => PRIVATE.some((r) => r.test(ip));
const okHosts = new Map(); // host -> bool, for this browser's life
async function hostAllowed(host) {
  if (!host || /^localhost$/i.test(host) || /\.local$/i.test(host)) return false;
  if (okHosts.has(host)) return okHosts.get(host);
  let ok = false;
  try {
    const ips = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true })).map((a) => a.address);
    ok = ips.length > 0 && !ips.some(isPrivate);
  } catch { ok = false; }
  okHosts.set(host, ok);
  return ok;
}

function chromePath() {
  const list = require('./whatsapp').BROWSERS || [];
  return list.find((p) => p && fs.existsSync(p));
}

async function open() {
  clearTimeout(closeTimer);
  if (!browser?.connected) {
    const exe = chromePath();
    if (!exe) throw new Error('no Chrome or Edge on this machine');
    browser = await require('puppeteer').launch({
      executablePath: exe, headless: true,
      args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--incognito', '--no-first-run'],
    });
  }
  const ctx = await browser.createBrowserContext(); // nothing kept between pages
  const page = await ctx.newPage();
  await page.setViewport({ width: 1280, height: 900 });
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    try {
      const u = new URL(req.url());
      if (u.protocol === 'data:' || u.protocol === 'blob:') return req.continue();
      if (!/^https?:$/.test(u.protocol) || !(await hostAllowed(u.hostname))) return req.abort('blockedbyclient');
      if (req.isNavigationRequest() && req.method() !== 'GET') return req.abort('blockedbyclient'); // no form posts
      if (['media', 'font'].includes(req.resourceType())) return req.abort();
      req.continue();
    } catch { req.abort().catch(() => {}); }
  });
  return { page, done: async () => { await ctx.close().catch(() => {}); closeTimer = setTimeout(() => { browser?.close().catch(() => {}); browser = null; }, 120000); } };
}

// One page at a time (the server is small).
const serial = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

async function goto(page, url) {
  const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
  if (!(await hostAllowed(u.hostname))) throw new Error(`that address isn't allowed (${u.hostname})`);
  await page.goto(u.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await new Promise((r) => setTimeout(r, 1200)); // let scripts put the content in
}

function read(url, max = 8000) {
  return serial(async () => {
    const { page, done } = await open();
    try {
      await goto(page, url);
      const r = await page.evaluate(() => {
        for (const s of document.querySelectorAll('script,style,noscript,svg,iframe')) s.remove();
        const main = document.querySelector('article, main, [role=main]') || document.body;
        return { title: document.title, url: location.href, text: (main?.innerText || '').replace(/\n{3,}/g, '\n\n').trim() };
      });
      return { ...r, text: r.text.slice(0, max), cut: r.text.length > max };
    } finally { await done(); }
  });
}

// Three sources side by side: Google News (its public RSS feed: dated headlines, for anything recent), Wikipedia
// (its search API, for facts), and DuckDuckGo's (or Bing's) result page, which on its own often misses the point of a question.
const FILLER = /\b(kapan|siapa|apa|apakah|berapa|dimana|di mana|gimana|bagaimana|kenapa|yang|itu|ini|sih|dong|ya|when|what|who|where|how|is|the|does|did|will)\b/gi;
const plain = (s) => String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
async function news(query, n = 6) {
  const res = await fetch(`https://news.google.com/rss/search?${new URLSearchParams({ q: query, hl: 'id', gl: 'ID', ceid: 'ID:id' })}`, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`news ${res.status}`);
  return parseRss(await res.text(), n);
}
function parseRss(xml, n = 6) {
  return [...String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, n).map(([, it]) => {
    const tag = (t) => plain((new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`).exec(it) || [])[1]);
    const d = new Date(tag('pubDate'));
    return { title: tag('title'), url: tag('link'), snippet: `News${Number.isNaN(+d) ? '' : `, ${d.toISOString().slice(0, 10)}`}${tag('source') ? `, ${tag('source')}` : ''}` };
  }).filter((x) => x.title);
}
async function wiki(query, lang = 'en', n = 2) {
  const res = await fetch(`https://${lang}.wikipedia.org/w/api.php?${new URLSearchParams({ action: 'query', format: 'json', generator: 'search', gsrsearch: query, gsrlimit: String(n), prop: 'extracts|info', exintro: '1', explaintext: '1', exsentences: '8', inprop: 'url' })}`,
    { headers: { 'User-Agent': 'desk-pet (https://github.com/SyuQyu/desk-pet)' }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`wikipedia ${res.status}`);
  return Object.values((await res.json()).query?.pages || {}).sort((a, b) => a.index - b.index)
    .map((p) => ({ title: `${p.title} (Wikipedia)`, url: p.fullurl, snippet: plain(p.extract).slice(0, 1000) }));
}
async function search(query) {
  const topic = String(query).replace(FILLER, ' ').replace(/[?!]/g, ' ').replace(/\s+/g, ' ').trim() || query;
  const got = await Promise.allSettled([wiki(topic), news(topic), web(query, 6)]);
  got.forEach((r) => { if (r.status === 'rejected') console.error('[browse]', r.reason?.message); });
  if (got.every((r) => r.status === 'rejected')) throw new Error('the search sites could not be reached');
  return got.flatMap((r) => r.value || []).filter((r) => fits(query, r));
}
// Search pages sometimes answer a program with results about something else entirely: those are dropped.
// Fits = the words of the question are in it, at least two of them (one when it has only one).
function fits(query, r) {
  const words = [...new Set(String(query).toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [])].filter((w) => !/^(20\d\d|yang|dan|untuk|dari|the|and|for|with|site|apa|vs)$/.test(w));
  const text = `${r.title} ${r.snippet || ''} ${r.url}`.toLowerCase();
  return !words.length || words.filter((w) => text.includes(w)).length >= Math.min(2, words.length);
}
async function web(query, n) {
  const found = await duck(query, n).catch((e) => { console.log('[browse] duckduckgo', e.message); return []; });
  return found.length ? found : bing(query, n);
}
async function duck(query, n = 8) {
  const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, { headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36', 'Accept-Language': 'id,en;q=0.8' }, signal: AbortSignal.timeout(9000) });
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  return parseDuck(await r.text(), n);
}
// Its links are //duckduckgo.com/l/?uddg=<the real URL>; ads go through y.js and are skipped.
function parseDuck(html, n = 8) {
  const out = [];
  for (const block of String(html).split(/(?=<h2 class="result__title")/).slice(1)) {
    const a = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(block);
    if (!a) continue;
    let url = plain(a[1]);
    try { const u = new URL(url, 'https://duckduckgo.com'); url = u.searchParams.get('uddg') || u.href; } catch { continue; }
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue;
    out.push({ title: plain(a[2]), url, snippet: plain((/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(block) || [])[1]) });
    if (out.length >= n) break;
  }
  return out;
}

// Bing, for when DuckDuckGo can't be reached (some Indonesian networks block it). Its links go through bing.com/ck/a?u=a1<base64url of the real URL>.
function bing(query, n = 8) {
  return serial(async () => {
    const { page, done } = await open();
    try {
      await goto(page, `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=id`);
      const raw = await page.evaluate((n) => [...document.querySelectorAll('#b_results > li.b_algo')].slice(0, n).map((r) => {
        const a = r.querySelector('h2 a');
        return { title: (a?.textContent || '').replace(/\s+/g, ' ').trim(), url: a?.href || '', snippet: (r.querySelector('.b_caption p, p')?.textContent || '').replace(/\s+/g, ' ').trim() };
      }), n);
      return raw.map((x) => ({ ...x, url: realLink(x.url) })).filter((x) => /^https?:\/\//.test(x.url));
    } finally { await done(); }
  });
}
function realLink(href) {
  try {
    const u = new URL(href);
    const enc = u.hostname.endsWith('bing.com') && u.searchParams.get('u');
    if (enc && enc.startsWith('a1')) return Buffer.from(enc.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  } catch {}
  return href;
}

function screenshot(url) {
  return serial(async () => {
    const { page, done } = await open();
    try {
      await goto(page, url);
      return { image: await page.screenshot({ type: 'jpeg', quality: 70 }), title: await page.title(), url: page.url() };
    } finally { await done(); }
  });
}

module.exports = { read, search, parseRss, parseDuck, fits, screenshot, hostAllowed, isPrivate };
