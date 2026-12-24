// What she did, and how the user shapes it:
//   - a log of every tool that ran ("tadi kamu ngapain aja?"), kept 7 days
//   - undo of the last thing she did, for the tools that can be undone ("batalin", "balikin")
//   - standing permissions: "gak usah nanya lagi buat nutup app" skips the Yes for that tool
//     (never for sending, deleting, power or code)
//   - routines: "bikin rutinitas mode kerja: fokus 25 menit, puter lofi, tutup discord", then "mode kerja"
//   - scheduled tasks, on the server only: "tiap pagi jam 8 kirim ringkasan email ke discord"
// Stored with store.js (the server's database, or JSON files on the PC) in the data folder.
const path = require('path');
const store = require('./store');

const LOG_DAYS = 7;
const UNDO_MS = 60 * 60000; // only things done in the last hour can be undone
let dir = null;
let log = [], trust = [], routines = {}, schedules = [];
let scheduler = null;
let undoing = false; // what undo_last runs is logged, but is not itself undone by the next "batalin" // set by server.js: { next(task) } so new tasks are picked up

const file = (n) => path.join(dir, 'data', n);
function init(userDir) {
  if (dir === userDir) return;
  dir = userDir;
  log = store.read(file('action-log.json')) || [];
  trust = (store.read(file('trust.json')) || {}).tools || [];
  routines = store.read(file('routines.json')) || {};
  schedules = store.read(file('schedules.json')) || [];
}
const saveLog = () => store.write(file('action-log.json'), log);
const saveTrust = () => store.write(file('trust.json'), { tools: trust });
const saveRoutines = () => store.write(file('routines.json'), routines);
const saveSchedules = () => store.write(file('schedules.json'), schedules);
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();

// ---------- the log ----------
// Results that mean nothing happened: these are logged but never undone.
const FAILED = /^(failed|error|no app|not a valid|unknown|only|i can only|the user said no|no whatsapp|no file|nothing|can't|cannot|.*\bisn'?t reachable\b)/i;
function record(name, args, out, via) {
  if (!dir || NOT_LOGGED.has(name)) return;
  const at = Date.now();
  const ok = !FAILED.test(String(out || '').trim());
  const undo = ok && !undoing ? undoFor(name, args || {}, String(out || '')) : null;
  log.push({ at, tool: name, args: shortArgs(args), out: String(out || '').slice(0, 200), via: via || null, ...(undo ? { undo } : {}), ...(undoing ? { byUndo: true } : {}), ...(ok ? {} : { failed: true }) });
  log = log.filter((e) => at - e.at < LOG_DAYS * 86400000).slice(-400);
  saveLog();
}
const NOT_LOGGED = new Set(['action_log', 'memory_recall', 'get_ai_cost', 'habits_summary', 'user_profile', 'held_actions']);
function shortArgs(a) {
  const o = {};
  for (const [k, v] of Object.entries(a || {})) o[k] = typeof v === 'string' ? v.slice(0, 120) : v;
  if (o.code) o.code = `${String(o.code).slice(0, 60)}…`;
  return o;
}
const clock = (t) => new Date(t).toLocaleTimeString('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit' });
const dayOf = (t) => new Date(t).toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });

// ---------- undo ----------
// The opposite of a tool call, or null when it can't be undone.
function undoFor(name, a, out) {
  switch (name) {
    case 'open_app': return { name: 'close_app', args: { name: a.name } };
    case 'close_app': return { name: 'open_app', args: { name: a.name } };
    case 'focus_mode': return a.action === 'start' ? { name: 'focus_mode', args: { action: 'stop' } } : null;
    case 'voice_control': return { name: 'voice_control', args: { what: a.what, on: a.on === false } };
    case 'whatsapp_watch':
      if (a.action === 'add' && a.who) return { name: 'whatsapp_watch', args: { action: 'remove', who: a.who } };
      return null;
    case 'media':
      if (a.action === 'volume_up') return { name: 'media', args: { action: 'volume_down', times: a.times || 5 } };
      if (a.action === 'volume_down') return { name: 'media', args: { action: 'volume_up', times: a.times || 5 } };
      if (a.action === 'mute' || a.action === 'play_pause') return { name: 'media', args: { action: a.action } };
      return null;
    case 'set_volume': {
      const was = /\(was (\d+)%\)/.exec(out);
      return was ? { name: 'set_volume', args: { percent: Number(was[1]) } } : null;
    }
    case 'set_brightness': {
      const was = /\(was (\d+)%\)/.exec(out);
      return was ? { name: 'set_brightness', args: { percent: Number(was[1]) } } : null;
    }
    case 'window_control':
      if (a.action === 'minimize' || a.action === 'maximize') return { name: 'window_control', args: { action: 'restore', app: a.app } };
      return null;
    case 'discord_status':
      if (a.action === 'on' || a.action === 'off') return { name: 'discord_status', args: { action: a.action === 'on' ? 'off' : 'on' } };
      return a.action === 'set' ? { name: 'discord_status', args: { action: 'clear' } } : null;
    case 'trust_action': return { name: 'trust_action', args: { tool: a.tool, on: a.on === false } };
    case 'routine':
      if (a.action === 'save' && a.name) return { name: 'routine', args: { action: 'delete', name: a.name } };
      return null;
    case 'schedule_task': {
      const id = /\[id (\w+)\]/.exec(out);
      return a.action === 'add' && id ? { name: 'schedule_task', args: { action: 'remove', id: id[1] } } : null;
    }
    case 'expense': {
      const id = /\[id (\w+)\]/.exec(out);
      return a.action === 'add' && id ? { name: 'expense', args: { action: 'remove', what: id[1] } } : null;
    }
    case 'my_rules': { // back to the list as it was before this change
      const v = /\[v (\w+)\]/.exec(out);
      return v ? { name: 'my_rules', args: { action: 'restore', rule: v[1] } } : null;
    }
    case 'when_then': {
      const id = /\[id (\w+)\]/.exec(out);
      return a.action === 'add' && id ? { name: 'when_then', args: { action: 'remove', which: id[1] } } : null;
    }
    case 'memory_save': return null; // "lupain itu" does this better
    default: return null;
  }
}

// ---------- standing permissions ----------
// Never skipped, whatever the user said: these send, delete, spend, run code or turn the PC off.
const NEVER_TRUST = /send|delete|power|run_code|long_task|email_|calendar_change|box_file|lock_pc|forget|gmail|reply|discord|meeting_record|held_|when_then|my_ways|my_rules/;
const trusted = (name) => trust.includes(name) && !NEVER_TRUST.test(name);

// ---------- tools ----------
// bind(execute): the tools that run other tools (routines, undo) need actions.execute.
function tools(execute, allTools) {
  const canAsk = () => Object.entries(allTools).filter(([n, t]) => t.confirm && !NEVER_TRUST.test(n)).map(([n]) => n);
  return {
    action_log: {
      description: 'What you (the assistant) actually did: every action you ran, with time, where it was asked from (PC, Discord), and the result. Use for "tadi kamu ngapain aja?", "what did you do today", "kemarin kamu buka apa", "kenapa tadi kebuka X". Never answer that from memory.',
      params: { day: { type: 'string', enum: ['today', 'yesterday', 'recent'], description: 'today (default), yesterday, or recent = the last 15 whatever the day' } },
      optional: ['day'],
      async run({ day }) {
        const now = Date.now();
        let list = log;
        if (day === 'yesterday') list = log.filter((e) => dayOf(e.at) === dayOf(now - 86400000));
        else if (day !== 'recent') list = log.filter((e) => dayOf(e.at) === dayOf(now));
        list = list.slice(-25);
        if (!list.length) return `Nothing was done ${day === 'yesterday' ? 'yesterday' : day === 'recent' ? 'lately' : 'today'}.`;
        return `Actions (${list.length}, oldest first):\n${list.map((e) => `${clock(e.at)}${e.via ? ` [${e.via}]` : ''} ${e.tool} ${JSON.stringify(e.args)} -> ${e.out.slice(0, 100)}`).join('\n')}`;
      },
    },
    undo_last: {
      description: 'Undo the last thing you did, when it can be undone: close an app you opened, stop focus mode, set the volume or brightness back, remove a watch rule, routine, schedule or permission you just added, turn a voice setting back. Use for "batalin", "balikin", "undo", "gak jadi", "cancel that". Say plainly when it can\'t be undone.',
      params: {},
      async run(_, ctx) {
        // The newest thing she did that isn't undone yet (each "batalin" steps one further back).
        const now = Date.now();
        // Only looking something up isn't something to undo.
        const e = [...log].reverse().find((x) => x.tool !== 'undo_last' && !/^(list|status|read|history)$/.test(x.args?.action) && !x.byUndo && !x.undone && !x.failed && now - x.at < UNDO_MS);
        if (!e) return 'Failed: nothing recent to undo.';
        if (!e.undo) return `Failed: the last action (${e.tool}: ${e.out.slice(0, 80)}) can't be undone.`;
        undoing = true;
        let out;
        try { out = await execute(e.undo.name, e.undo.args, ctx); } finally { undoing = false; }
        if (!FAILED.test(String(out).trim())) { e.undone = true; saveLog(); }
        return `Undid ${e.tool} from ${clock(e.at)}: ${out}`;
      },
    },
    trust_action: {
      description: `Remember that the user doesn't want to be asked first for one kind of action ("gak usah nanya lagi buat nutup app" = close_app on), or wants to be asked again (on=false). Only these can be skipped: ${canAsk().join(', ')}. Sending, deleting, power, locking and running code are always asked. tool="list" shows the current ones.`,
      params: { tool: { type: 'string', description: 'The tool name, or "list"' }, on: { type: 'boolean', description: 'true = stop asking; false = ask again' } },
      optional: ['on'],
      async run({ tool, on }) {
        if (tool === 'list' || !tool) return trust.length ? `Not asking first for: ${trust.join(', ')}.` : 'Everything that needs a Yes is still asked.';
        if (!allTools[tool]) return `Failed: no action called ${tool}.`;
        if (!allTools[tool].confirm) return `${tool} never asks first anyway.`;
        if (NEVER_TRUST.test(tool)) return `Failed: ${tool} is always asked first, for safety. That can't be turned off.`;
        if (on === false) { trust = trust.filter((t) => t !== tool); saveTrust(); return `OK: ${tool} asks first again.`; }
        if (!trust.includes(tool)) { trust.push(tool); saveTrust(); }
        return `OK: ${tool} won't ask first any more (say "tanya lagi" to undo).`;
      },
    },
    routine: {
      description: 'The user\'s own routines: one name that runs several actions in a row. save: "bikin rutinitas mode kerja: fokus 25 menit, puter lofi di spotify, tutup discord" (steps = the actions, in order, as tool calls with their arguments). run: "mode kerja", "jalanin rutinitas pagi". list / delete. Each step is a real tool call; ones that need a Yes still ask.',
      params: {
        action: { type: 'string', enum: ['save', 'run', 'list', 'delete'] },
        name: { type: 'string', description: 'Routine name, e.g. "mode kerja"' },
        steps: {
          type: 'array', description: 'For save: the actions in order',
          items: { type: 'object', properties: { tool: { type: 'string' }, args: { type: 'object' } }, required: ['tool'] },
        },
      },
      optional: ['name', 'steps'],
      async run({ action, name, steps }, ctx) {
        const key = norm(name);
        if (action === 'list') {
          const all = Object.entries(routines);
          return all.length ? `Routines: ${all.map(([n, r]) => `"${n}" (${r.steps.map((s) => s.tool).join(' → ')})`).join('; ')}.` : 'No routines yet. Example: "bikin rutinitas mode kerja: fokus 25 menit, puter lofi".';
        }
        if (!key) return 'Failed: which routine? Give it a name.';
        if (action === 'delete') {
          if (!routines[key]) return `Failed: no routine called "${name}".`;
          delete routines[key]; saveRoutines(); return `Deleted the routine "${key}".`;
        }
        if (action === 'save') {
          const list = (Array.isArray(steps) ? steps : []).slice(0, 10);
          if (!list.length) return 'Failed: a routine needs at least one step.';
          for (const s of list) {
            if (!allTools[s.tool]) return `Failed: there's no action called ${s.tool}.`;
            if (['routine', 'schedule_task', 'undo_last', 'trust_action'].includes(s.tool)) return `Failed: ${s.tool} can't be a step of a routine.`;
          }
          routines[key] = { steps: list.map((s) => ({ tool: s.tool, args: s.args || {} })), made: Date.now() };
          saveRoutines();
          return `Saved the routine "${key}": ${list.map((s) => `${s.tool} ${JSON.stringify(s.args || {})}`).join(' → ')}. Say "${key}" to run it.`;
        }
        const r = routines[key];
        if (!r) return `Failed: no routine called "${name}". ${Object.keys(routines).length ? `There are: ${Object.keys(routines).join(', ')}.` : ''}`;
        const outs = [];
        for (const s of r.steps) outs.push(`${s.tool}: ${await execute(s.tool, s.args, ctx)}`);
        return `Ran the routine "${key}":\n${outs.join('\n')}`;
      },
    },
    schedule_task: {
      description: 'Repeating or one-time tasks that run on their own at a time, and send the result to Discord: "tiap pagi jam 8 rangkum email sama jadwalku", "setiap jumat jam 5 sore cek harga emas", "besok jam 7 ingetin bawa laptop". task = what to do, said as the user would say it to you. list / remove (by id). Not for one-off reminders in a few minutes: use set_timer for those.',
      params: {
        action: { type: 'string', enum: ['add', 'list', 'remove'] },
        time: { type: 'string', description: 'HH:MM, 24-hour, Jakarta time' },
        days: { type: 'string', description: '"daily", "weekdays", "weekends", "once" (next time it comes), or days like "mon,fri"' },
        task: { type: 'string', description: 'What to do then, e.g. "rangkum email yang belum kebaca dan jadwal hari ini"' },
        id: { type: 'string', description: 'For remove' },
      },
      optional: ['time', 'days', 'task', 'id'],
      async run({ action, time, days, task, id }) {
        if (action === 'list') {
          return schedules.length ? `Scheduled: ${schedules.map((s) => `[id ${s.id}] ${s.time} ${s.days}: ${s.task}`).join('; ')}.` : 'Nothing scheduled.';
        }
        if (action === 'remove') {
          const before = schedules.length;
          schedules = schedules.filter((s) => s.id !== id);
          if (schedules.length === before) return `Failed: no scheduled task with id ${id}.`;
          saveSchedules(); return `Removed the scheduled task ${id}.`;
        }
        if (!scheduler) return 'Failed: scheduled tasks run on the server, which isn\'t reachable right now.';
        const m = /^(\d{1,2})[:.](\d{2})$/.exec(String(time || '').trim());
        if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return 'Failed: give the time as HH:MM, e.g. 08:00.';
        const d = parseDays(days);
        if (!d) return 'Failed: days must be daily, weekdays, weekends, once, or names like mon,fri.';
        if (!String(task || '').trim()) return 'Failed: what should I do then?';
        const s = { id: Math.random().toString(36).slice(2, 7), time: `${m[1].padStart(2, '0')}:${m[2]}`, days: d, task: String(task).trim().slice(0, 300), made: Date.now() };
        schedules.push(s); saveSchedules();
        return `Scheduled [id ${s.id}]: ${s.days} at ${s.time} (Jakarta), "${s.task}". The result goes to Discord.`;
      },
    },
  };
}
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const ID_DAYS = { minggu: 'sun', senin: 'mon', selasa: 'tue', rabu: 'wed', kamis: 'thu', jumat: 'fri', sabtu: 'sat' };
function parseDays(days) {
  const d = norm(days || 'daily');
  if (['daily', 'weekdays', 'weekends', 'once'].includes(d)) return d;
  if (/^(tiap hari|setiap hari|everyday|every day)$/.test(d)) return 'daily';
  const list = d.split(/[ ,]+/).map((x) => ID_DAYS[x] || x.slice(0, 3)).filter((x) => DAY_NAMES.includes(x));
  return list.length ? [...new Set(list)].join(',') : null;
}

// ---------- the scheduler (server.js) ----------
// Every 30 s: a task whose minute has come (Jakarta time) runs once, through run(task) -> reply text.
function startScheduler(run) {
  scheduler = { run };
  const tick = async () => {
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Jakarta' }));
    const hm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const day = DAY_NAMES[now.getDay()];
    const stamp = `${dayOf(Date.now())} ${hm}`;
    for (const s of [...schedules]) {
      if (s.time !== hm || s.last === stamp) continue;
      const due = s.days === 'daily' || s.days === 'once' || (s.days === 'weekdays' && !['sat', 'sun'].includes(day))
        || (s.days === 'weekends' && ['sat', 'sun'].includes(day)) || String(s.days).split(',').includes(day);
      if (!due) continue;
      s.last = stamp;
      if (s.days === 'once') schedules = schedules.filter((x) => x !== s);
      saveSchedules();
      try { await run(s); } catch (e) { console.log('[schedule]', s.id, e.message); }
    }
  };
  setInterval(tick, 30000).unref?.();
  return { tick };
}

// The routine a whole message names: "mode kerja", "jalanin rutinitas mode kerja", "rutinitas pagi dong".
function routineFor(text) {
  const t = norm(text).replace(/^(?:jalanin|jalankan|run|start|mulai|aktifin|nyalain)\s+/, '').replace(/^(?:rutinitas|routine)\s+/, '').replace(/\s+(?:dong|ya|yuk|please|pls)$/, '');
  return routines[t] ? t : null;
}

module.exports = { init, record, trusted, tools, startScheduler, routineFor, parseDays, _state: () => ({ log, trust, routines, schedules }) };
