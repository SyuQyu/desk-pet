// Drives habits.js on a fake clock and a fake foreground window, in a throwaway folder, until a nudge
// fires. Used by `node scripts/test-habits.js` and by PET_SELFTEST_NUDGE=<kind> (shows it on the pet).
const fs = require('fs');
const os = require('os');
const path = require('path');
const habits = require('../habits');

const IGNORE = ['bank', 'password', '1password', 'bitwarden', 'incognito', 'inprivate'];

// Fake days of history so the profile has something to learn from: weekday mornings in VS Code.
function seedHistory(dir, endDay, days = 6) {
  fs.mkdirSync(dir, { recursive: true });
  for (let i = 1; i <= days; i++) {
    const d = new Date(endDay); d.setDate(d.getDate() - i); d.setHours(12, 0, 0, 0);
    const lines = [];
    const add = (h0, m0, mins, p, c) => {
      for (let k = 0; k < mins * 2; k++) {
        const t = new Date(d); t.setHours(h0, m0, 0, 0); t.setSeconds(k * 30);
        lines.push(JSON.stringify({ t: t.toTimeString().slice(0, 8), p, c }));
      }
    };
    add(8, 30, 120, 'code', 'work');
    add(13, 0, 60, 'chrome', 'browsing');
    add(20, 0, 100, 'robloxplayerbeta', 'games');
    add(24, 10, 20, 'discord', 'chat'); // just after midnight → still the same habit day
    fs.writeFileSync(path.join(dir, `${habits.dayKey(d)}.jsonl`), `${lines.join('\n')}\n`);
  }
}

// kind: games | lateNight | stretch | morningApp. Returns { kind, text, ticks, dir }.
async function run(kind, { say = () => {}, confirm, character = () => 'female', keep = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'habits-demo-'));
  const learning = { enabled: true, nudges: true, trackActiveApps: true, ignoreWindowsMatching: IGNORE };
  // A Monday, so the weekday-morning rule applies.
  const plan = {
    games: { start: '2026-12-07T19:00:00', proc: 'RobloxPlayerBeta', title: 'Roblox', maxMin: 240 },
    lateNight: { start: '2026-12-08T01:40:00', proc: 'chrome', title: 'Some page - Google Chrome', maxMin: 5 },
    stretch: { start: '2026-12-07T13:00:00', proc: 'Code', title: 'habits.js - desk-pet', maxMin: 180 },
    morningApp: { start: '2026-12-07T08:40:00', proc: 'chrome', title: 'News - Google Chrome', maxMin: 120 },
  }[kind];
  if (!plan) throw new Error(`unknown nudge kind ${kind}`);
  if (kind === 'morningApp') seedHistory(dir, new Date(plan.start));
  let now = new Date(plan.start), shown = null;
  habits.start({
    dir, getConfig: () => learning, now: () => now, idleSeconds: () => 0, character,
    foreground: async () => ({ ok: true, proc: plan.proc, title: plan.title }),
    say: (t) => { shown = t; say(t); },
    confirm: confirm || (async (t) => { shown = t; say(t); return false; }),
  });
  habits.stop(); // we tick by hand
  let ticks = 0;
  for (; ticks < plan.maxMin * 2 && !shown; ticks++) {
    await habits.tick(now);
    now = new Date(now.getTime() + 30000);
  }
  if (!keep) fs.rmSync(dir, { recursive: true, force: true });
  return { kind, text: shown, ticks, fakeMinutes: ticks / 2, dir };
}

module.exports = { run, seedHistory, IGNORE };
