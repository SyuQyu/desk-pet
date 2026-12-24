// Questions that wait for the user. A Yes/No in Discord used to be a No when nobody answered in time, so a mail she
// prepared while they were in a meeting was simply lost. Now the action is written down before she asks: no answer in
// time means "not yet", and the same buttons still work for a day, also after a restart of the server.
// Only actions that mean the same thing tomorrow can wait; "lock the PC" or "delete my last message" can't.
// A late Yes counts for exactly the question that was asked: the action asks its own question again first, and when
// that one is different by now (the event moved, the mail changed), the user is asked anew (actions.js).
// A drafted WhatsApp reply waits here too (waflow.js), as `whatsapp_draft`.
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

const HOURS = 24, MAX = 30, DRAFT = 'whatsapp_draft';
const CAN_WAIT = new Set([DRAFT, 'whatsapp_send', 'whatsapp_watch', 'calendar_change', 'email_send', 'long_task', 'my_rules', 'my_ways', 'when_then']);
let dir = null, on = false, list = [];
const file = () => path.join(dir, 'data', 'held.json');
const save = () => store.write(file(), list);
function init(userDir) { if (dir === userDir) return; dir = userDir; list = store.read(file()) || []; }
const open = (now = Date.now()) => list.filter((x) => x.until > now);
const get = (id) => open().find((x) => x.id === id) || null;
const canWait = (tool) => on && !!dir && CAN_WAIT.has(tool);

// q = what the user is asked, mark = the version of what they see (a mail draft can change behind the same words).
// Gives null when this can't wait: then no answer is a No, as before.
function make({ tool, args, q, mark = null, via = null, userText = '', hours = HOURS }) {
  if (!canWait(tool)) return null;
  const now = Date.now();
  const it = { id: crypto.randomBytes(6).toString('hex'), tool, args: JSON.parse(JSON.stringify(args || {})), q: String(q), mark, via, userText: String(userText || '').slice(0, 500), at: now, until: now + hours * 3600000 };
  list = [...open(now), it].slice(-MAX); save();
  return it;
}
// Out of the list for good: the caller carries it out or drops it. Only the first of two presses gets it.
function take(id) {
  const it = get(id);
  if (it) { list = list.filter((x) => x !== it); save(); }
  return it;
}
function set(id, patch) { const it = get(id); if (it) { Object.assign(it, patch); save(); } return it; }

const at = (t) => new Date(t).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', hour: '2-digit', minute: '2-digit' });
const short = (x, n = 220) => x.q.replace(/\s+/g, ' ').slice(0, n);
const line = (x) => `[${x.id.slice(0, 4)}] ${short(x)} (asked ${at(x.at)}, waits until ${at(x.until)})`;
function pickOne(what) {
  const l = open(), w = String(what || '').trim().toLowerCase();
  if (!w) return l.length === 1 ? l[0] : null;
  const words = w.split(/\s+/).filter((x) => x.length > 2);
  const hit = l.filter((x) => x.id.startsWith(w) || x.q.toLowerCase().includes(w));
  const loose = hit.length ? hit : l.filter((x) => words.length && words.every((y) => x.q.toLowerCase().includes(y)));
  return loose.length === 1 ? loose[0] : null;
}

const SOUNDS = /\b(nunggu(in)?|menunggu|tunggu(in)?|waiting)\b.{0,30}\b(aku|ku|gw|gue|saya|jawaban\w*|me|my|answer)\b|\b(belum|blm|belom) (aku |ku ?|gw )?(jawab|bales|konfirmasi|setuju\w*)\b|\b(yang|yg)\b.{0,30}\btadi\b.{0,30}\b(jadi|gak usah|ga usah|kirim aja|batal|iya|oke|lanjut)\b/i;
const tools = {
  held_actions: {
    description: 'Things you asked the user a Yes for that they haven\'t answered yet; they wait a day. list: "apa aja yang nunggu aku?", "ada yang belum aku jawab?", "tadi kamu nanya apa?". do: they want one done after all ("yang email tadi jadi, kirim aja"); they still get the Yes button. drop: "yang tadi gak usah".',
    params: { action: { type: 'string', enum: ['list', 'do', 'drop'] }, which: { type: 'string', description: 'do/drop: its id from the list, or words from it' } },
    optional: ['which'],
    confirm: ({ action, which }) => (action === 'do' ? pickOne(which)?.q || null : null),
    async run({ action, which }, ctx) {
      const l = open();
      if (action === 'list') return l.length ? `Waiting for the user's answer (the buttons in Discord still work):\n${l.map(line).join('\n')}` : 'Nothing is waiting for an answer.';
      const it = pickOne(which);
      if (!it) return l.length ? `Failed: not clear which one. Waiting are:\n${l.map(line).join('\n')}` : 'Failed: nothing is waiting for an answer.';
      if (action === 'do' && !ctx?.runHeld) return 'Failed: this can only be done on the server.';
      if (!take(it.id)) return 'Failed: that one was answered already.';
      return action === 'drop' ? `Dropped, it won't be done: ${short(it)}` : ctx.runHeld(it);
    },
  },
};
module.exports = { init, make, take, get, set, open, canWait, tools, at, short, DRAFT, sounds: (t) => SOUNDS.test(String(t || '')),
  start: () => { on = true; }, // only on the server, which is always there for the late answer
  _reset: () => { dir = null; list = []; on = false; } };
