// WhatsApp watch rules: "setiap pesan dari A, catat aja terus hapus". A message from a watched contact is
// written to the WhatsApp notes (data/wa-notes.json), not announced, and with delete on, deleted on the
// user's own WhatsApp ("delete for me": WhatsApp can't remove someone else's message from their phone).
// Rules live in data/wa-watch.json and sync between the PC and the server (sync.js); notes stay where taken.
const fs = require('fs');
const path = require('path');

const NOTES_MAX = 500;
let dir = null, rules = [], updated = 0, notes = [], onChange = null;

const file = (n) => path.join(dir, 'data', n);
function load() {
  try { const j = JSON.parse(fs.readFileSync(file('wa-watch.json'), 'utf8')); rules = j.rules || []; updated = j.updated || 0; } catch { rules = []; updated = 0; }
  try { notes = JSON.parse(fs.readFileSync(file('wa-notes.json'), 'utf8')); } catch { notes = []; }
}
function init(userDir) { if (dir !== userDir) { dir = userDir; load(); } }
function saveRules(silent) {
  fs.mkdirSync(path.dirname(file('wa-watch.json')), { recursive: true });
  fs.writeFileSync(file('wa-watch.json'), JSON.stringify({ updated, rules }, null, 1));
  if (!silent) onChange?.(exportRules());
}
const norm = (s) => String(s || '').toLowerCase().replace(/^[~+]/, '').trim();

// The rule for this sender, if any: by saved/WhatsApp name (contains) or by number.
function match({ name, number, groupName }) {
  const n = norm(name), num = String(number || '').replace(/\D/g, '');
  return rules.find((r) => {
    const k = norm(r.who), kn = k.replace(/\D/g, '');
    if (kn.length >= 6 && num && num.endsWith(kn)) return true;
    return k.length >= 2 && (n.includes(k) || (groupName && norm(groupName) === k));
  }) || null;
}

function add(who, { del = true } = {}) {
  who = String(who || '').trim().slice(0, 60);
  if (!who) return null;
  rules = rules.filter((r) => norm(r.who) !== norm(who));
  const r = { who, delete: !!del, added: Date.now() };
  rules.push(r); updated = Date.now(); saveRules();
  return r;
}
function remove(who) {
  const before = rules.length;
  rules = rules.filter((r) => !norm(r.who).includes(norm(who)) && !norm(who).includes(norm(r.who)));
  if (rules.length === before) return false;
  updated = Date.now(); saveRules();
  return true;
}
const list = () => rules.slice();

function note(rule, { name, text, at }) {
  notes.push({ who: rule.who, from: name, text: String(text || '').slice(0, 2000), at: at || Date.now() });
  if (notes.length > NOTES_MAX) notes = notes.slice(-NOTES_MAX);
  try { fs.mkdirSync(path.dirname(file('wa-notes.json')), { recursive: true }); fs.writeFileSync(file('wa-notes.json'), JSON.stringify(notes, null, 1)); } catch {}
}
function readNotes(who, max = 20) {
  const k = norm(who);
  return notes.filter((x) => !k || norm(x.who).includes(k) || norm(x.from).includes(k)).slice(-max);
}

// For the system prompt: when the user's message names a watched contact, that contact's latest notes,
// so she remembers what they sent (their messages are gone from WhatsApp, the notes are her memory of them).
function notesFor(userText, max = 12) {
  const t = norm(userText);
  const hit = rules.filter((r) => { const k = norm(r.who); return k.length >= 2 && t.includes(k); });
  const lines = [];
  for (const r of hit) {
    const n = readNotes(r.who, max);
    lines.push(n.length
      ? `WhatsApp messages from ${r.who} that you noted${r.delete ? ' (and deleted from the user\'s WhatsApp)' : ''}, oldest first:\n${n.map((x) => `- ${new Date(x.at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}: ${x.text}`).join('\n')}`
      : `You watch ${r.who} on WhatsApp${r.delete ? ' (note + delete)' : ''}, but no messages from them have come in since.`);
  }
  return lines.join('\n');
}

// ---------- sync: the whole rule list, the newer one wins ----------
const exportRules = () => ({ updated, rules });
function mergeRules(state) {
  if (!state || !Array.isArray(state.rules) || !(state.updated > updated)) return false;
  rules = state.rules; updated = state.updated; saveRules(true);
  console.log('[wawatch] rules synced:', rules.map((r) => r.who).join(', ') || 'none');
  return true;
}
const setOnChange = (fn) => { onChange = fn; };

module.exports = { init, match, add, remove, list, note, readNotes, notesFor, exportRules, mergeRules, setOnChange };
