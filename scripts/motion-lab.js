// Motion lab: runs the pet's renderer in a hidden window on a virtual clock, so her movement can be looked at
// frame by frame and measured (foot slide, sudden jumps) without touching the running pet, the relay or the AI.
//   npx electron scripts/motion-lab.js <scenario.js> <out folder>
// A scenario exports async ({ run, step, shot, sheet, log }) => {}; see scripts/motion/*.js.
const { app, BrowserWindow, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');

const APP = path.join(__dirname, '..');
const args = process.argv.slice(process.argv.findIndex((a) => /motion-lab/.test(a)) + 1);
const scenario = require(path.resolve(args[0])), out = path.resolve(args[1] || 'motion-out');
fs.mkdirSync(out, { recursive: true });
app.setPath('userData', path.join(out, 'profile'));
app.commandLine.appendSwitch('force-device-scale-factor', process.env.LAB_SCALE || '1');

function config() {
  const c = JSON.parse(fs.readFileSync(path.join(APP, 'config.json'), 'utf8'));
  const who = process.env.PET_CHARACTER || c.character, dir = path.join(APP, 'models', who);
  const urls = (d, re) => Object.fromEntries((fs.existsSync(d) ? fs.readdirSync(d) : []).filter((f) => re.test(f))
    .map((f) => [path.basename(f, path.extname(f)).toLowerCase(), pathToFileURL(path.join(d, f)).href]));
  return { ...c, ...c.characters[who], characterKey: who, hasKeys: {}, speak: false, wakeWord: false, walk: true, selftestAct: 'lab', ...(process.env.LAB_CONFIG ? JSON.parse(process.env.LAB_CONFIG) : {}),
    modelUrl: Object.values(urls(dir, /\.(vrm|glb)$/i))[0], animations: { ...urls(path.join(APP, 'animations'), /\.(fbx|json)$/i), ...(process.env.LAB_CLIPS ? urls(process.env.LAB_CLIPS, new RegExp(process.env.LAB_CLIPS_RE || '\\.json$', 'i')) : {}) },
    props: urls(path.join(APP, 'models', 'props'), /^(tv|bed|pouf)\.glb$/i) };
}

app.whenReady().then(async () => {
  const pre = path.join(out, 'preload.js');
  fs.writeFileSync(pre, `(${preload})(${JSON.stringify(config())})`);
  const win = new BrowserWindow({ width: 320, height: 580, useContentSize: true, show: false, frame: false, transparent: true,
    webPreferences: { preload: pre, contextIsolation: false, nodeIntegration: false, sandbox: false, backgroundThrottling: false } });
  win.webContents.on('console-message', (e) => { if (process.env.LAB_VERBOSE || e.level === 'error') console.log('[page]', e.message); });
  await win.loadFile(path.join(APP, 'src', 'index.html'));
  const run = (js) => win.webContents.executeJavaScript(js, true);
  for (let i = 0; i < 200 && !(await run('!!window.labReady?.()')); i++) await new Promise((r) => setTimeout(r, 200));
  await run(`(async () => { const g = {};
    for (const m of ['state', 'stage', 'behavior', 'activities', 'loop', 'props', 'poses']) Object.assign(g, { [m]: await import('./pet/' + m + '.js') });
    window.M = g; window.S = g.state.S; lab.start(); })()`);
  const step = (secs, probe = 'null') => run(`lab.step(${secs}, () => (${probe}))`);
  const shot = async (label = '') => ({ label, img: nativeImage.createFromDataURL(await run('lab.shot()')) });
  // A strip of frames in one picture, on a mid grey, cropped to where she is.
  const sheet = async (name, shots) => {
    const urls = shots.map((s) => [s.label, s.img.toDataURL()]);
    const url = await run(`lab.sheet(${JSON.stringify(urls)})`);
    fs.writeFileSync(path.join(out, name), nativeImage.createFromDataURL(url).toPNG());
    console.log('wrote', name);
  };
  try { await scenario({ run, step, shot, sheet, log: console.log, out }); } catch (e) { console.error('scenario failed', e); process.exitCode = 1; }
  app.exit(process.exitCode || 0);
});

// Runs in the page before its scripts: a stand-in for window.pet and a clock that only moves when told to.
function preload(cfg) {
  const realNow = performance.now.bind(performance), realTimeout = window.setTimeout.bind(window), realRaf = window.requestAnimationFrame.bind(window);
  let virtual = false, t = 0, id = 1e6, rafs = [], timers = [];
  performance.now = () => (virtual ? t : realNow());
  const dateNow = Date.now.bind(Date); let date0 = 0; Date.now = () => (virtual ? Math.round(date0 + t) : dateNow());
  window.requestAnimationFrame = (f) => { rafs.push(f); if (!virtual) realRaf(() => {}); return ++id; };
  window.setTimeout = (f, ms = 0, ...a) => { const x = { id: ++id, at: performance.now() + (ms || 0), f: () => f(...a) }; timers.push(x);
    if (!virtual) realTimeout(() => { if (!virtual && timers.includes(x)) { timers = timers.filter((y) => y !== x); x.f(); } }, ms); return x.id; };
  window.clearTimeout = (i) => { timers = timers.filter((x) => x.id !== i); };
  window.setInterval = (f, ms, ...a) => { const go = () => { x.at = performance.now() + ms; timers.push(x); f(...a); }; const x = { id: ++id, at: performance.now() + ms, f: go }; timers.push(x); return x.id; };
  window.clearInterval = window.clearTimeout;
  const flush = () => new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
  const on = {}, over = { getConfig: async () => cfg, focusState: async () => ({ phase: 'off' }), walk: async (dx) => { lab.x += dx; lab.moves.push([t, dx]); return lab.edge?.(lab.x) || 0; }, peekEnd: async () => null };
  window.pet = new Proxy({}, { get: (_o, k) => over[k] || (/^on[A-Z]/.test(k) ? (f) => { on[k] = f; } : async () => null) });
  window.lab = {
    x: 0, moves: [], on, over, frames: 0,
    start() { date0 = dateNow(); t = realNow(); virtual = true; },
    // Moves the clock on by secs in display refreshes of 1/60 s; probe() is read after every frame drawn.
    async step(secs, probe) {
      const got = [], end = t + secs * 1000;
      while (t < end - 0.01) {
        t += 1000 / 60;
        for (const x of timers.filter((y) => y.at <= t).sort((a, b) => a.at - b.at)) if (timers.includes(x)) { timers = timers.filter((y) => y !== x); x.f(); }
        await flush();
        const now = rafs; rafs = [];
        for (const f of now) f(t);
        await flush(); await flush();
        if (now.length) { lab.frames++; const p = probe(); if (p !== null) got.push({ t: t / 1000, ...p }); }
      }
      return got;
    },
    shot: () => { M.stage.renderer.render(M.stage.scene, M.stage.camera); return document.querySelector('canvas').toDataURL(); }, // the picture only lasts until it is shown
    async sheet(list) {
      const z = devicePixelRatio, w = 320 * z, h = 420 * z, cols = Math.min(Math.round(6 / z), list.length), c = document.createElement('canvas');
      c.width = cols * w; c.height = Math.ceil(list.length / cols) * h;
      const g = c.getContext('2d'); g.fillStyle = '#7d8590'; g.fillRect(0, 0, c.width, c.height); g.font = '18px sans-serif';
      for (let i = 0; i < list.length; i++) {
        const im = new Image(); im.src = list[i][1]; await im.decode();
        const x = (i % cols) * w, y = Math.floor(i / cols) * h, k = im.width / 320;
        g.drawImage(im, 0, 160 * k, 320 * k, 420 * k, x, y, w, h); g.fillStyle = '#fff'; g.fillText(list[i][0], x + 8, y + 22);
      }
      return c.toDataURL();
    },
  };
  window.labReady = () => rafs.length > 0 && !!document.querySelector('canvas');
}
