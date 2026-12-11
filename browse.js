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

// Bing: DuckDuckGo is blocked by Indonesian DNS. Its links go through bing.com/ck/a?u=a1<base64url of the real URL>.
function search(query, n = 8) {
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

module.exports = { read, search, screenshot, hostAllowed, isPrivate };
