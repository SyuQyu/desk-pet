// Settings tabs: the left rail, unsaved dots, "needs you" badges, last tab remembered, and the find box.
// Every panel stays in the DOM (only hidden), so settings.js keeps binding by id and live statuses
// (WhatsApp QR, Google / Spotify / Discord state) keep updating on tabs that aren't open.
(() => {
  const KEY = 'settings.tab';
  const tabs = [...document.querySelectorAll('[role=tab]')];
  const byName = Object.fromEntries(tabs.map((t) => [t.dataset.tab, t]));
  const panelOf = (t) => document.getElementById(t.getAttribute('aria-controls'));
  const page = document.getElementById('page');
  const dirty = new Set();
  const needs = {}; // tab -> Map(reason key -> text)

  function show(name, { focusTab = false } = {}) {
    const tab = byName[name] || tabs[0];
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      panelOf(t).hidden = !on;
    }
    if (focusTab) tab.focus();
    page.scrollTop = 0;
    try { localStorage.setItem(KEY, tab.dataset.tab); } catch { /* storage off: just don't remember */ }
    return panelOf(tab);
  }

  // Keyboard: arrows move between tabs (and open them), Home/End jump to the ends.
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => show(t.dataset.tab));
    t.addEventListener('keydown', (e) => {
      const go = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (go === undefined) return;
      e.preventDefault();
      show(tabs[(go + tabs.length) % tabs.length].dataset.tab, { focusTab: true });
    });
  });

  // ---------- dots and badges ----------
  function paint(name) {
    const t = byName[name];
    const reasons = [...(needs[name]?.values() || [])];
    const badge = t.querySelector('.badge');
    badge.hidden = !reasons.length;
    badge.textContent = reasons.length > 1 ? String(reasons.length) : '!';
    t.querySelector('.dirty').hidden = !dirty.has(name);
    const words = [...reasons, ...(dirty.has(name) ? ['Not saved yet'] : [])].join('. ');
    t.title = words;
    if (words) t.setAttribute('aria-description', words); else t.removeAttribute('aria-description');
  }
  // flag('connections', 'wa', 'WhatsApp: scan the QR code') turns a reason on; flag(tab, key) with no text turns it off.
  function flag(name, key, text) {
    if (!byName[name]) return;
    needs[name] = needs[name] || new Map();
    if (text) needs[name].set(key, text); else needs[name].delete(key);
    paint(name);
  }
  const tabOf = (el) => el.closest('[role=tabpanel]')?.id.replace(/^p-/, '');
  function touch(el) { const n = tabOf(el); if (n && !dirty.has(n)) { dirty.add(n); paint(n); } }
  function clean() { const was = [...dirty]; dirty.clear(); was.forEach(paint); }

  // Edits made by hand mark their tab; values filled in by load() fire no events.
  for (const ev of ['input', 'change']) {
    page.addEventListener(ev, (e) => { if (e.target.matches('input, select, textarea')) touch(e.target); });
  }
  document.querySelectorAll('.who button').forEach((b) => b.addEventListener('click', () => touch(b)));

  // ---------- find a setting ----------
  const find = document.getElementById('find');
  const out = document.getElementById('findList');
  const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
  // Every control row and section heading, with the words that describe it.
  const index = [...page.querySelectorAll('[role=tabpanel] :is(h3, label, .row, details.steps)')].map((el) => {
    const name = tabOf(el);
    const title = norm((el.matches('h3') ? el : el.querySelector('.lab, summary'))?.textContent || '').replace(/ · .*$/, '');
    return { el, name, title, text: norm(el.textContent) };
  }).filter((x) => x.title);
  let hits = [];
  let active = -1;

  function close() { out.hidden = true; find.setAttribute('aria-expanded', 'false'); find.removeAttribute('aria-activedescendant'); active = -1; }
  function mark(i) {
    active = i;
    [...out.children].forEach((li, j) => li.setAttribute('aria-selected', String(j === i)));
    if (i >= 0 && out.children[i]) { find.setAttribute('aria-activedescendant', out.children[i].id); out.children[i].scrollIntoView({ block: 'nearest' }); }
  }
  function search() {
    const q = norm(find.value);
    if (!q) { close(); return; }
    const words = q.split(' ');
    hits = index.filter((x) => words.every((w) => x.text.includes(w)))
      .sort((a, b) => (b.title.includes(q) - a.title.includes(q)))
      .slice(0, 9);
    out.replaceChildren(...(hits.length ? hits.map((h, i) => {
      const li = Object.assign(document.createElement('li'), { id: `find-${i}`, role: 'option' });
      li.append(h.title[0].toUpperCase() + h.title.slice(1),
        Object.assign(document.createElement('small'), { textContent: byName[h.name].querySelector('.t').textContent }));
      li.addEventListener('mousedown', (e) => { e.preventDefault(); go(h); });
      return li;
    }) : [Object.assign(document.createElement('li'), { className: 'none', textContent: 'No setting by that name.' })]));
    out.hidden = false;
    find.setAttribute('aria-expanded', 'true');
    mark(hits.length ? 0 : -1);
  }
  // Open the tab, bring the setting into view, let it glow once, put the cursor in it.
  function go(h) {
    close();
    find.value = '';
    jump(h.name, h.el);
  }
  function jump(name, el) {
    show(name);
    if (!el) { byName[name].focus(); return; }
    el.scrollIntoView({ block: 'center' });
    // Glow once; drop the class after, or reopening this tab later would replay it.
    el.classList.remove('found'); void el.offsetWidth; el.classList.add('found');
    el.addEventListener('animationend', () => el.classList.remove('found'), { once: true });
    setTimeout(() => el.classList.remove('found'), 2000); // reduced motion: no animation, no animationend
    const ctl = el.matches('input, select, textarea, summary') ? el : el.querySelector('input:not([type=hidden]), select, textarea, summary, button');
    (ctl || byName[name]).focus({ preventScroll: true });
  }
  find.addEventListener('input', search);
  find.addEventListener('blur', () => setTimeout(close, 100));
  find.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && hits.length) { e.preventDefault(); mark((active + 1) % hits.length); }
    else if (e.key === 'ArrowUp' && hits.length) { e.preventDefault(); mark((active - 1 + hits.length) % hits.length); }
    else if (e.key === 'Enter' && hits[active]) { e.preventDefault(); go(hits[active]); }
    else if (e.key === 'Escape') { if (find.value) { find.value = ''; close(); } else find.blur(); }
  });
  // Ctrl+F jumps to the find box.
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); find.focus(); find.select(); }
  });
  // In-text links to another tab: <a data-jump="ai">AI &amp; cost</a>
  document.querySelectorAll('a[data-jump]').forEach((a) => {
    a.tabIndex = 0;
    a.addEventListener('click', () => jump(a.dataset.jump));
    a.addEventListener('keydown', (e) => { if (e.key === 'Enter') jump(a.dataset.jump); });
  });

  let last = null;
  try { last = localStorage.getItem(KEY); } catch { /* ignore */ }
  show(last);

  window.tabs = { show, flag, clean, jump, touch };
})();
