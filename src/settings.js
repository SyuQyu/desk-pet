// Settings page: loads config.json through the main process, edits one character at a time, saves.
const $ = (id) => document.getElementById(id);
const EDGE = {
  en: ['en-US-AvaMultilingualNeural', 'en-US-EmmaMultilingualNeural', 'en-US-AvaNeural', 'en-US-AnaNeural', 'en-US-JennyNeural',
    'en-US-AndrewMultilingualNeural', 'en-US-BrianMultilingualNeural', 'en-US-ChristopherNeural', 'en-US-GuyNeural'],
  id: ['id-ID-GadisNeural', 'id-ID-ArdiNeural', 'en-US-AvaMultilingualNeural', 'en-US-EmmaMultilingualNeural',
    'en-US-AndrewMultilingualNeural', 'en-US-BrianMultilingualNeural'],
};
let cfg, keys, wardrobe = {}, editing;
const FOCUS_DEFAULTS = { minutes: 25, shortBreak: 5, longBreak: 15, longEvery: 4, autoStart: false, nudges: true, distractions: [], letThrough: [] };
const num = (id, lo, hi, d) => Math.min(hi, Math.max(lo, Math.round(Number($(id).value)) || d));
const list = (id) => $(id).value.split(',').map((x) => x.trim()).filter(Boolean);

const fillSelect = (el, list, value) => {
  const all = value && !list.includes(value) ? [value, ...list] : list;
  el.innerHTML = all.map((v) => `<option value="${v}">${v.replace(/Neural$/, '')}</option>`).join('');
  el.value = value || list[0];
};
// Accepts a full fish.audio link or a bare 32-char ID.
const fishId = (v) => (String(v).match(/[0-9a-f]{32}/i) || [''])[0].toLowerCase();

function showCharacter(key) {
  if (editing) stash();
  editing = key;
  document.querySelectorAll('.who button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.char === key)));
  const c = cfg.characters[key];
  $('name').value = c.name || '';
  $('personality').value = c.personality || '';
  $('wakeNames').value = (c.wakeNames || [c.name]).join(', ');
  $('fishId').value = c.voice?.fish?.referenceId || '';
  const all = { ...wardrobe[key], auto: 'their own choice: another one each day, pajamas at night' };
  $('outfit').replaceChildren(...Object.entries(all).map(([n, d]) => new Option(`${n[0].toUpperCase()}${n.slice(1)} (${d})`, n)));
  $('outfit').value = all[cfg.outfit?.[key]] ? cfg.outfit[key] : 'everyday';
  fillSelect($('edgeEn'), EDGE.en, c.voice?.voices?.en);
  fillSelect($('edgeId'), EDGE.id, c.voice?.voices?.id);
}

// Keep edits of the character on screen before switching to the other one.
function stash() {
  const c = cfg.characters[editing];
  c.name = $('name').value.trim() || c.name;
  c.personality = $('personality').value.trim();
  c.wakeNames = $('wakeNames').value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  cfg.outfit = { ...(cfg.outfit || {}), [editing]: $('outfit').value };
  c.voice = c.voice || {};
  c.voice.fish = { ...(c.voice.fish || {}), referenceId: fishId($('fishId').value) };
  c.voice.voices = { en: $('edgeEn').value, id: $('edgeId').value };
  document.querySelector(`[data-name="${editing}"]`).textContent = c.name;
}

function showKeys() {
  document.querySelectorAll('[data-key]').forEach((el) => {
    const on = keys[el.dataset.key];
    el.textContent = on ? '· saved' : '· not set';
    el.classList.toggle('on', on);
  });
  tabs.flag('ai', 'openrouter', keys.OPENROUTER_API_KEY ? null : 'Add the OpenRouter key: she can\'t chat without it');
}

// AI cost (usage.js): today / week / month and a per-feature table.
const FEATURE_NAMES = { chat: 'Chat', tools: 'PC control', memory: 'Memory notes', whatsapp: 'WhatsApp drafts', briefing: 'Briefing', screen: 'Screen look', tiktok: 'TikTok', clipboard: 'Clipboard' };
const usd = (v) => (v > 0 && v < 0.01 ? `$${v.toFixed(4)}` : `$${v.toFixed(2)}`);
function showCost(s) {
  const box = (id, p, extra) => {
    const el = $(id);
    el.querySelector('strong').textContent = usd(p.cost);
    el.querySelector('small').textContent = extra || `${p.calls} calls`;
  };
  const cap = s.dailyCap;
  box('spendToday', s.today, cap > 0 ? (s.overCap ? `over the ${usd(cap)} cap` : `${Math.round((s.today.cost / cap) * 100)}% of ${usd(cap)}`) : `${s.today.calls} calls, no cap`);
  $('spendToday').classList.toggle('over', !!s.overCap);
  tabs.flag('ai', 'cap', s.overCap ? 'Over today\'s cost cap' : null);
  box('spendWeek', s.week);
  box('spendMonth', s.month);
  const rows = s.features.filter((f) => s.month.features[f] || s.week.features[f] || s.today.features[f]);
  const cell = (p, f) => { const v = p.features[f]?.cost || 0; return `<td class="${v ? '' : 'zero'}">${usd(v)}</td>`; };
  $('costTable').querySelector('tbody').innerHTML = rows.length
    ? rows.map((f) => `<tr><td>${FEATURE_NAMES[f] || f}</td>${cell(s.today, f)}${cell(s.week, f)}${cell(s.month, f)}</tr>`).join('')
    : '<tr><td class="zero" colspan="4">No AI calls logged yet.</td></tr>';
}

async function load() {
  ({ config: cfg, keys, wardrobe } = await window.settings.load());
  for (const [k, c] of Object.entries(cfg.characters)) {
    const el = document.querySelector(`[data-name="${k}"]`);
    if (el) el.textContent = c.name;
  }
  $('speak').checked = cfg.speak !== false;
  $('wake').checked = cfg.wake?.enabled !== false;
  $('wakeEngine').value = cfg.wake?.engine === 'cloud' ? 'cloud' : 'local';
  listMics(cfg.mic || '');
  $('walk').checked = cfg.walk !== false;
  $('roam').checked = cfg.roam !== false;
  $('followUser').checked = cfg.followUser !== false;
  $('friend').value = ['off', 'sometimes'].includes(cfg.friend) ? cfg.friend : 'ask';
  $('autoStart').checked = !!cfg.autoStart;
  $('memOn').checked = cfg.memory?.enabled !== false;
  showMemory(await window.settings.memoryList());
  showRules(await window.settings.rulesList());
  showBond(await window.settings.bondView());
  $('costCap').value = cfg.cost?.dailyCap ?? 0.5;
  $('cheapModel').value = cfg.cost?.cheapModel || '';
  showCost(await window.settings.usageSummary());
  $('autoUpdate').checked = cfg.autoUpdate !== false;
  const info = await window.settings.info();
  $('animHint').hidden = info.animations > 0;
  $('animDir').textContent = info.animDir;
  showUpdate(info.update, info);
  $('aboutVersion').textContent = `Desk Pet ${info.version}`;
  if (cfg.clipboardHotkey) $('clipKey').textContent = cfg.clipboardHotkey.replace(/Control|CommandOrControl/g, 'Ctrl');
  const w = cfg.whatsapp || {};
  $('waNotify').checked = w.notify !== false;
  $('waGroups').checked = w.ignoreGroups !== false;
  $('waAuto').value = (w.autoReply || []).join(', ');
  showWa(await window.settings.waState());
  const br = { enabled: true, time: '05:00', city: '', language: 'auto', ...(cfg.briefing || {}) };
  $('brEnabled').checked = br.enabled !== false;
  $('brTime').value = br.time; $('brCity').value = br.city; $('brLang').value = br.language;
  $('gRemind').checked = cfg.google?.reminders !== false;
  $('gRemindMin').value = cfg.google?.remindMinutes ?? 10;
  $('gPrivacy').checked = cfg.google?.mailPrivacy !== false;
  $('gHide').value = (cfg.google?.mailHide || []).join(', ');
  showGoogle(await window.settings.googleState());
  $('spFocus').checked = !!cfg.spotify?.focusMusic;
  $('spFocusList').value = cfg.spotify?.focusPlaylist || '';
  showSpotify(await window.settings.spotifyState());
  const d = cfg.discord || {};
  $('dPc').checked = d.allowPc !== false;
  $('dLook').checked = !!d.allowLook;
  $('dAway').checked = d.awayDm !== false;
  $('dAwayMin').value = d.awayMinutes ?? 10;
  showDiscord(await window.settings.discordState());
  $('pOn').checked = !!cfg.presence?.enabled;
  $('pAbout').checked = cfg.presence?.about !== false;
  $('pDaily').checked = cfg.presence?.daily !== false;
  $('pButton').checked = !!cfg.presence?.button;
  showPresence(await window.settings.presenceState());
  $('mischief').value = cfg.mischief || 'sometimes';
  $('perf').value = cfg.performance || 'balanced';
  $('learnOn').checked = !!cfg.learning?.enabled;
  $('learnNudges').checked = cfg.learning?.nudges !== false;
  const f = { ...FOCUS_DEFAULTS, ...(cfg.focus || {}) };
  $('focusMin').value = f.minutes; $('focusShort').value = f.shortBreak; $('focusLong').value = f.longBreak; $('focusEvery').value = f.longEvery;
  $('focusAuto').checked = !!f.autoStart; $('focusNudge').checked = f.nudges !== false;
  $('focusApps').value = (f.distractions || []).join(', '); $('focusLet').value = (f.letThrough || []).join(', ');
  fileFolders = [...(cfg.files?.folders || [])]; showFolders();
  $('sleepMin').value = Math.round((cfg.sleepAfterSec ?? 120) / 60);
  $('chatModel').value = cfg.ai?.chatModel || '';
  $('toolModel').value = cfg.ai?.toolModel || '';
  $('visionModel').value = cfg.ai?.visionModel || '';
  showKeys();
  showCharacter(cfg.character || 'female');
}

document.querySelectorAll('.who button').forEach((b) => b.addEventListener('click', () => showCharacter(b.dataset.char)));
document.querySelectorAll('a[data-href]').forEach((a) => a.addEventListener('click', () => window.settings.openLink(a.dataset.href)));

// The folders she may take files from when you ask from your phone (pcfiles.js checks them again on every file).
let fileFolders = [];
function showFolders() {
  const ul = $('fileFolders');
  ul.replaceChildren();
  if (!fileFolders.length) ul.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'None, so she can\'t send or read files.' }));
  for (const f of fileFolders) {
    const li = document.createElement('li');
    const del = Object.assign(document.createElement('button'), { className: 'del', type: 'button', textContent: '×', title: 'Remove this folder from the list' });
    del.setAttribute('aria-label', `Remove folder from the list: ${f}`);
    del.addEventListener('click', () => { fileFolders = fileFolders.filter((x) => x !== f); showFolders(); tabs.touch($('fileAdd')); });
    li.append(Object.assign(document.createElement('span'), { className: 'txt', textContent: f }), del);
    ul.append(li);
  }
}
$('fileAdd').addEventListener('click', async () => {
  const r = await window.settings.pickFolder();
  if (r.error) { $('status').textContent = `Can't use that one: ${r.error}.`; return; }
  if (r.path && !fileFolders.includes(r.path)) { fileFolders.push(r.path); showFolders(); tabs.touch($('fileAdd')); }
});

$('testVoice').addEventListener('click', async () => {
  stash();
  const btn = $('testVoice'); btn.disabled = true; btn.textContent = 'Loading…';
  const r = await window.settings.testVoice(editing, cfg.characters[editing].voice);
  btn.disabled = false; btn.textContent = 'Play sample';
  if (r.error) { $('status').textContent = `Voice failed: ${r.error}`; return; }
  $('status').textContent = r.voice.startsWith('fish:') ? 'Playing the Fish Audio voice.' : `Playing ${r.voice} (Edge).`;
  const p = $('player');
  p.src = URL.createObjectURL(new Blob([r.audio], { type: 'audio/mpeg' }));
  p.play();
});

// Mic names only show once the page may use the mic, so open it for a moment, then list them.
async function listMics(current) {
  const sel = $('mic');
  try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); } catch {}
  const mics = (await navigator.mediaDevices.enumerateDevices())
    .filter((d) => d.kind === 'audioinput' && d.label && !/^(default|communications)$/i.test(d.deviceId));
  for (const m of mics) sel.add(new Option(m.label, m.label));
  if (current && !mics.some((m) => m.label === current)) sel.add(new Option(`${current} (not plugged in)`, current));
  sel.value = current;
}

$('save').addEventListener('click', async () => {
  stash();
  const sleepMin = Math.min(120, Math.max(1, Number($('sleepMin').value) || 2));
  const patch = {
    character: editing,
    characters: cfg.characters,
    speak: $('speak').checked,
    wake: { ...(cfg.wake || {}), enabled: $('wake').checked, engine: $('wakeEngine').value },
    mic: $('mic').value,
    walk: $('walk').checked,
    roam: $('roam').checked,
    followUser: $('followUser').checked,
    friend: $('friend').value,
    autoStart: $('autoStart').checked,
    memory: { ...(cfg.memory || {}), enabled: $('memOn').checked },
    autoUpdate: $('autoUpdate').checked,
    whatsapp: { notify: $('waNotify').checked, ignoreGroups: $('waGroups').checked,
      autoReply: $('waAuto').value.split(',').map((s) => s.trim()).filter(Boolean) },
    google: { mailPrivacy: $('gPrivacy').checked, mailHide: $('gHide').value.split(',').map((x) => x.trim()).filter(Boolean),
      reminders: $('gRemind').checked, remindMinutes: Math.min(60, Math.max(1, Number($('gRemindMin').value) || 10)) },
    spotify: { focusMusic: $('spFocus').checked, focusPlaylist: $('spFocusList').value.trim() },
    presence: { enabled: $('pOn').checked, about: $('pAbout').checked, daily: $('pDaily').checked, button: $('pButton').checked },
    discord: { allowPc: $('dPc').checked, allowLook: $('dLook').checked, awayDm: $('dAway').checked, awayMinutes: num('dAwayMin', 1, 240, 10) },
    files: { folders: fileFolders },
    outfit: cfg.outfit,
    mischief: $('mischief').value,
    performance: $('perf').value,
    learning: { ...(cfg.learning || {}), enabled: $('learnOn').checked, nudges: $('learnNudges').checked },
    briefing: { enabled: $('brEnabled').checked, time: $('brTime').value || '05:00', city: $('brCity').value.trim(), language: $('brLang').value },
    focus: { minutes: num('focusMin', 1, 180, 25), shortBreak: num('focusShort', 1, 60, 5), longBreak: num('focusLong', 1, 90, 15),
      longEvery: num('focusEvery', 2, 12, 4), autoStart: $('focusAuto').checked, nudges: $('focusNudge').checked,
      distractions: list('focusApps'), letThrough: list('focusLet') },
    sleepAfterSec: sleepMin * 60,
    cost: { dailyCap: Math.min(100, Math.max(0, Number($('costCap').value) || 0)), cheapModel: $('cheapModel').value.trim() || 'google/gemini-2.5-flash-lite' },
    ai: { ...(cfg.ai || {}), chatModel: $('chatModel').value.trim() || cfg.ai.chatModel, toolModel: $('toolModel').value.trim() || cfg.ai.toolModel,
      visionModel: $('visionModel').value.trim() || cfg.ai.visionModel || 'google/gemini-2.5-flash-lite' },
  };
  const newKeys = {};
  document.querySelectorAll('[data-env]').forEach((el) => { if (el.value.trim()) newKeys[el.dataset.env] = el.value.trim(); });
  $('save').disabled = true;
  const r = await window.settings.save(patch, newKeys);
  $('save').disabled = false;
  if (!r.ok) { $('status').textContent = 'Could not save.'; return; }
  tabs.clean();
  keys = r.keys; showKeys();
  document.querySelectorAll('[data-env]').forEach((el) => { el.value = ''; });
  $('status').textContent = `Saved. ${cfg.characters[editing].name} is restarting.`;
});

const WA_LABEL = { off: 'off', starting: 'starting…', qr: 'scan the QR code', connecting: 'connecting…', ready: 'connected', error: 'error' };
function showWa(s) {
  $('waStatus').textContent = `· ${WA_LABEL[s.status] || s.status}${s.me ? ` as ${s.me}` : ''}${s.error ? ` — ${s.error}` : ''}`;
  $('waStatus').classList.toggle('on', s.status === 'ready');
  $('waQrBox').hidden = !(s.status === 'qr' && s.qr);
  if (s.qr) { // the QR image only exists once there is a code to show
    let img = $('waQr');
    if (!img) { img = Object.assign(document.createElement('img'), { id: 'waQr', alt: 'WhatsApp login QR code', width: 220, height: 220 }); $('waQrSlot').replaceWith(img); }
    img.src = s.qr;
  }
  $('waConnect').hidden = ['starting', 'qr', 'connecting', 'ready'].includes(s.status);
  $('waLogout').hidden = !['qr', 'connecting', 'ready'].includes(s.status);
  tabs.flag('connections', 'wa', s.status === 'qr' ? 'WhatsApp: scan the QR code' : s.status === 'error' ? 'WhatsApp: error' : null);
}
window.settings.onWaState(showWa);
$('waConnect').addEventListener('click', async () => showWa(await window.settings.waConnect()));
$('waLogout').addEventListener('click', async () => showWa(await window.settings.waLogout()));

// Memory: deletes apply right away (no Save needed).
function showMemory(facts) {
  const ul = $('memList');
  ul.replaceChildren();
  $('memCount').textContent = `· ${facts.length} ${facts.length === 1 ? 'fact' : 'facts'}`;
  $('memClear').hidden = !facts.length;
  if (!facts.length) {
    ul.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'Nothing yet. Tell her about yourself.' }));
    return;
  }
  for (const f of facts) {
    const li = document.createElement('li');
    const txt = Object.assign(document.createElement('span'), { className: 'txt' });
    txt.append(Object.assign(document.createElement('span'), { className: 'cat', textContent: f.category }), f.text);
    const del = Object.assign(document.createElement('button'), { className: 'del', type: 'button', textContent: '×', title: 'Forget this' });
    del.setAttribute('aria-label', `Forget: ${f.text}`);
    del.addEventListener('click', async () => showMemory(await window.settings.memoryDelete(f.id)));
    li.append(txt, del);
    ul.append(li);
  }
}
function showRules(rules) {
  const ul = $('ruleList');
  ul.replaceChildren();
  $('ruleCount').textContent = rules.length ? `· ${rules.length}` : '';
  if (!rules.length) ul.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'None yet. Correct her once and it lands here.' }));
  for (const r of rules) {
    const li = document.createElement('li');
    const txt = Object.assign(document.createElement('span'), { className: 'txt' });
    if (r.where !== 'everywhere') txt.append(Object.assign(document.createElement('span'), { className: 'cat', textContent: { chat: 'chat', whatsapp: 'WhatsApp', jobs: 'documents' }[r.where] || r.where }));
    txt.append(r.text);
    const del = Object.assign(document.createElement('button'), { className: 'del', type: 'button', textContent: '×', title: 'Remove this rule' });
    del.setAttribute('aria-label', `Remove rule: ${r.text}`);
    del.addEventListener('click', async () => showRules(await window.settings.rulesDelete(r.id)));
    li.append(txt, del);
    ul.append(li);
  }
}
function showBond(b) {
  $('bondName').textContent = `· ${b.name}`;
  $('bondBar').value = b.part;
  $('bondHint').textContent = !b.on ? 'Paused while "Remember things about me" is off.' : `${b.days > 1 ? `${b.days} days since you met. ` : ''}${b.next ? `Next: ${b.next}. ` : ''}It grows by talking, never shrinks, and changes only how she talks to you.`;
  const ul = $('bondList');
  ul.replaceChildren();
  if (!b.moments.length) ul.append(Object.assign(document.createElement('li'), { className: 'empty', textContent: 'No inside jokes or moments yet. She keeps the ones worth keeping.' }));
  for (const m of b.moments) {
    const li = document.createElement('li'), txt = Object.assign(document.createElement('span'), { className: 'txt' });
    txt.append(Object.assign(document.createElement('span'), { className: 'cat', textContent: m.kind }), m.text);
    const del = Object.assign(document.createElement('button'), { className: 'del', type: 'button', textContent: '×', title: 'Forget this' });
    del.setAttribute('aria-label', `Forget: ${m.text}`);
    del.addEventListener('click', async () => showBond(await window.settings.bondRemove(m.id)));
    li.append(txt, del);
    ul.append(li);
  }
}
$('bondReset').addEventListener('click', async () => {
  const b = $('bondReset'), label = 'Start over as strangers';
  if (!b.dataset.armed) { b.dataset.armed = '1'; b.textContent = 'Click again to start over'; setTimeout(() => { delete b.dataset.armed; b.textContent = label; }, 4000); return; }
  delete b.dataset.armed; b.textContent = label;
  showBond(await window.settings.bondReset());
});
$('memClear').addEventListener('click', async () => {
  const b = $('memClear');
  if (!b.dataset.armed) { // two clicks, so a slip doesn't wipe everything
    b.dataset.armed = '1'; b.textContent = 'Click again to forget everything';
    setTimeout(() => { delete b.dataset.armed; b.textContent = 'Forget everything'; }, 4000);
    return;
  }
  delete b.dataset.armed; b.textContent = 'Forget everything';
  showMemory(await window.settings.memoryClear());
  $('status').textContent = 'Forgot everything.';
});

// Learning: open the habits folder; delete asks for a second click within 4 s.
$('habitsOpen').addEventListener('click', () => window.settings.habitsOpen());
let delArmed = null;
$('habitsDelete').addEventListener('click', async () => {
  const b = $('habitsDelete');
  if (!delArmed) {
    b.textContent = 'Click again to delete';
    delArmed = setTimeout(() => { delArmed = null; b.textContent = 'Delete my data'; }, 4000);
    return;
  }
  clearTimeout(delArmed); delArmed = null;
  const r = await window.settings.habitsDelete();
  b.textContent = 'Delete my data';
  $('habitsMsg').textContent = r.deleted ? `Deleted ${r.deleted} file${r.deleted === 1 ? '' : 's'}. She has forgotten your habits.` : 'Nothing to delete.';
});

// Runs the briefing with the settings already saved; the pet says it.
$('brNow').addEventListener('click', async () => {
  const btn = $('brNow'); btn.disabled = true; btn.textContent = 'Gathering…';
  try { const r = await window.settings.briefingNow(); $('status').textContent = r.text ? 'She is telling you now.' : 'Nothing to say.'; }
  catch (err) { $('status').textContent = `Briefing failed: ${err.message}`; }
  finally { btn.disabled = false; btn.textContent = 'Brief me now'; }
});
// A connect badge: the login ran out or failed, or a client ID is saved but nothing is connected.
const needsLogin = (s, idKey) => ['expired', 'error'].includes(s.status) || (s.status === 'off' && !!keys?.[idKey]);
const G_LABEL = { off: 'not connected', 'no-client': 'paste a client ID first', waiting: 'finish in your browser…',
  connected: 'connected', expired: 'login expired, connect again', error: 'error' };
function showGoogle(s) {
  $('gStatus').textContent = `· ${G_LABEL[s.status] || s.status}${s.email ? ` as ${s.email}` : ''}${s.error ? ` — ${s.error}` : ''}`;
  $('gStatus').classList.toggle('on', s.status === 'connected');
  $('gConnect').hidden = s.status === 'connected';
  $('gConnect').disabled = s.status === 'waiting';
  $('gDisconnect').hidden = s.status !== 'connected';
  tabs.flag('connections', 'google', needsLogin(s, 'GOOGLE_CLIENT_ID') && `Google: ${G_LABEL[s.status]}`);
}
window.settings.onGoogleState(showGoogle);
$('gConnect').addEventListener('click', async () => {
  const k = {};
  document.querySelectorAll('[data-env^="GOOGLE_"]').forEach((el) => { if (el.value.trim()) k[el.dataset.env] = el.value.trim(); });
  showGoogle({ status: 'waiting' });
  const s = await window.settings.googleConnect(k);
  showGoogle(s);
  if (Object.keys(k).length) {
    document.querySelectorAll('[data-env^="GOOGLE_"]').forEach((el) => { el.value = ''; });
    ({ keys } = await window.settings.load()); showKeys();
  }
});
$('gDisconnect').addEventListener('click', async () => showGoogle(await window.settings.googleDisconnect()));
const SP_LABEL = { off: 'not connected', 'no-client': 'paste a client ID first', waiting: 'finish in your browser…',
  connected: 'connected', expired: 'login expired, connect again', error: 'error' };
function showSpotify(s) {
  const plan = s.product ? ` (${s.product === 'premium' ? 'Premium' : 'Free: media keys for playback'})` : '';
  $('spStatus').textContent = `· ${SP_LABEL[s.status] || s.status}${s.status === 'connected' && s.name ? ` as ${s.name}` : ''}${s.status === 'connected' ? plan : ''}${s.error ? ` — ${s.error}` : ''}`;
  $('spStatus').classList.toggle('on', s.status === 'connected');
  $('spConnect').hidden = s.status === 'connected';
  $('spConnect').disabled = s.status === 'waiting';
  $('spDisconnect').hidden = s.status !== 'connected';
  if (s.redirect) $('spRedirect').textContent = s.redirect;
  tabs.flag('connections', 'spotify', needsLogin(s, 'SPOTIFY_CLIENT_ID') && `Spotify: ${SP_LABEL[s.status]}`);
}
window.settings.onSpotifyState(showSpotify);
$('spConnect').addEventListener('click', async () => {
  const k = {};
  document.querySelectorAll('[data-env^="SPOTIFY_"]').forEach((el) => { if (el.value.trim()) k[el.dataset.env] = el.value.trim(); });
  showSpotify({ status: 'waiting' });
  const s = await window.settings.spotifyConnect(k);
  showSpotify(s);
  if (Object.keys(k).length) {
    document.querySelectorAll('[data-env^="SPOTIFY_"]').forEach((el) => { el.value = ''; });
    ({ keys } = await window.settings.load()); showKeys();
  }
});
$('spDisconnect').addEventListener('click', async () => showSpotify(await window.settings.spotifyDisconnect()));
// Discord (discord.js): connect with the token, pair with a code, unpair.
const D_LABEL = { off: 'off', 'no-token': 'paste a bot token first', connecting: 'connecting…', ready: 'connected', error: 'error' };
let dInvite = null;
function showDiscord(s) {
  const who = s.status === 'ready' ? (s.owner ? `, paired with @${s.owner.name}` : ', not paired yet') : '';
  $('dStatus').textContent = `· ${D_LABEL[s.status] || s.status}${s.bot ? ` as ${s.bot}` : ''}${who}${s.error ? ` — ${s.error}` : ''}`;
  $('dStatus').classList.toggle('on', s.status === 'ready' && !!s.owner);
  $('dPair').hidden = !(s.status === 'ready' && !s.owner && s.pairCode);
  $('dCode').textContent = s.pairCode || '';
  dInvite = s.invite;
  const live = ['connecting', 'ready'].includes(s.status);
  $('dConnect').hidden = live;
  $('dDisconnect').hidden = !live;
  $('dInvite').hidden = !(s.status === 'ready' && s.invite);
  $('dUnpair').hidden = !s.owner;
  tabs.flag('connections', 'discord', s.status === 'error' ? 'Discord: error'
    : s.status === 'ready' && !s.owner && s.pairCode ? 'Discord: DM the bot the pairing code' : null);
}
window.settings.onDiscordState(showDiscord);
// Her on the user's own profile (main/presence.js).
function showPresence(s) {
  $('pStatus').textContent = s.status === 'on' ? (s.line ? `Showing now: ${s.line}` : 'On.')
    : { waiting: 'Waiting for the Discord app to open.', 'no-app': 'Needs the bot token above.', error: `Discord refused it: ${s.error}` }[s.status] || '';
  $('pStatus').classList.toggle('on', s.status === 'on');
}
window.settings.onPresenceState(showPresence);
$('dConnect').addEventListener('click', async () => {
  const el = document.querySelector('[data-env="DISCORD_BOT_TOKEN"]');
  const k = el.value.trim() ? { DISCORD_BOT_TOKEN: el.value.trim() } : null;
  showDiscord({ status: 'connecting' });
  showDiscord(await window.settings.discordConnect(k));
  if (k) { el.value = ''; ({ keys } = await window.settings.load()); showKeys(); }
});
$('dDisconnect').addEventListener('click', async () => showDiscord(await window.settings.discordDisconnect()));
$('dUnpair').addEventListener('click', async () => showDiscord(await window.settings.discordUnpair()));
$('dInvite').addEventListener('click', () => { if (dInvite) window.settings.openLink(dInvite); });
let version = '';
function showUpdate(s, info) {
  if (info) version = info.packaged ? info.version : `${info.version} (from source, no updates)`;
  const t = {
    checking: 'checking…', latest: 'up to date', error: `couldn't check${s.error ? ` — ${s.error}` : ''}`,
    downloading: `downloading ${s.available || ''}${s.percent ? ` (${s.percent}%)` : ''}`, ready: `${s.available} ready — she'll ask to restart`,
  }[s.status];
  $('updState').textContent = `· version ${version}${t ? `, ${t}` : ''}`;
  $('updState').classList.toggle('on', s.status === 'latest' || s.status === 'ready');
  tabs.flag('about', 'update', s.status === 'ready' ? `Version ${s.available} is ready` : null);
}
window.settings.onUpdateState((s) => showUpdate(s));
$('checkUpdate').addEventListener('click', async () => showUpdate(await window.settings.checkUpdate()));
$('openAnim').addEventListener('click', () => window.settings.openAnimFolder());

load();
