// Keeps the PC's Desk Pet and the server (server mode on the VPS) in step over the relay:
//   - memory facts (memory.js): merged both ways, forgets included;
//   - lasting rules (rules.js), saved ways of working (ways.js) and WhatsApp watch rules (wawatch.js): the newer list wins;
//   - how close they are (bond.js): merged both ways;
//   - chat history (brain.js): each side's exchanges join the other's history, marked with where they happened
//     ("lewat Discord" on the PC, "di PC" on the server). Exchanges made while the other side is away wait in
//     data/sync-outbox.json and go across on the next connect.
// The transport is plugged in: send(msg) -> bool (false when not connected).
const fs = require('fs');
const path = require('path');
const brain = require('./brain');
const memory = require('./memory');
const wawatch = require('./wawatch');
const rules = require('./rules');
const ways = require('./ways');
const bond = require('./bond');

const OUTBOX_MAX = 60; // exchanges kept while the other side is away

function create({ dir, send, otherVia }) {
  const file = path.join(dir, 'data', 'sync-outbox.json');
  let outbox = [];
  try { outbox = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const save = () => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(outbox)); } catch {} };

  function flush() {
    if (!outbox.length) return;
    if (send({ type: 'turns', turns: outbox })) { outbox = []; save(); }
  }
  memory.setOnChange((state) => send({ type: 'memory', state }));
  wawatch.init(dir);
  wawatch.setOnChange((state) => send({ type: 'wawatch', state }));
  rules.init(dir);
  rules.setOnChange((state) => send({ type: 'rules', state }));
  ways.init(dir);
  ways.setOnChange((state) => send({ type: 'ways', state }));
  bond.setOnChange((state) => send({ type: 'bond', state }));
  brain.setOnTurn((t) => {
    outbox.push(t);
    if (outbox.length > OUTBOX_MAX) outbox = outbox.slice(-OUTBOX_MAX);
    save();
    flush();
  });

  return {
    // The other side just connected: our facts, then whatever it missed.
    connected() { send({ type: 'memory', state: memory.exportState() }); send({ type: 'wawatch', state: wawatch.exportRules() }); send({ type: 'rules', state: rules.exportState() }); send({ type: 'ways', state: ways.exportState() }); send({ type: 'bond', state: bond.exportState() }); flush(); },
    // A sync message from the other side. True if it was one.
    handle(m) {
      if (m.type === 'memory') { memory.merge(m.state); return true; }
      if (m.type === 'wawatch') { wawatch.mergeRules(m.state); return true; }
      if (m.type === 'rules') { rules.merge(m.state); return true; }
      if (m.type === 'ways') { ways.merge(m.state); return true; }
      if (m.type === 'bond') { bond.merge(m.state); return true; }
      if (m.type === 'turns') {
        for (const t of (Array.isArray(m.turns) ? m.turns : []).slice(-OUTBOX_MAX)) brain.addTurn(t, otherVia);
        return true;
      }
      return false;
    },
  };
}

module.exports = { create };
