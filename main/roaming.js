// Moving the pet window around: walking along the taskbar, hopping onto the title bar of the window
// you use and back down, falling when let go, and the harmless pranks (mischief).
const { ipcMain, screen } = require('electron');
const win32 = require('../win32');
const { sleep } = require('../util');
const { W, H, FEET, ui } = require('./context');
const { OWN_PROC, OWN_OR_DESKTOP, BROWSERS, foregroundShared, dipRect } = require('./windows');

let perch = null; // { minX, maxX, hwnd } in DIP while standing on another window's title bar

// ---------- riding along on a window ----------
// Sitting on a window's title bar she moves with it when it is dragged; she hops off (perch-lost) when it
// closes, minimizes or maximizes.
let follow = null, followTimer = null;
function stopFollow() { follow = null; clearInterval(followTimer); followTimer = null; }
function startFollow(hwnd) {
  stopFollow();
  if (!hwnd) return;
  follow = { hwnd, x: null, y: null };
  followTimer = setInterval(followPerch, 300);
}
async function followPerch() {
  const fw = follow;
  if (!fw) return;
  const i = await win32.windowInfo(fw.hwnd);
  if (follow !== fw) return;
  if (!i.ok || i.minimized || i.zoomed || !i.w) {
    stopFollow(); perch = null;
    if (ui.win && !ui.win.isDestroyed()) ui.win.webContents.send('perch-lost');
    return;
  }
  const f = frameDip(i);
  if (fw.x === null) { fw.x = f.x; fw.y = f.y; return; }
  const dx = f.x - fw.x, dy = f.y - fw.y;
  if (!dx && !dy) return;
  const b = ui.win.getBounds();
  ui.win.setPosition(Math.round(b.x + dx), Math.round(b.y + dy));
  if (perch) { perch.minX += dx; perch.maxX += dx; }
  fw.x = f.x; fw.y = f.y;
  if (process.env.PET_SELFTEST) console.log('[perch] rode along to', ui.win.getBounds().x, ui.win.getBounds().y);
}

// ---------- hanging from a window's top edge ----------
// Let go with her raised hands at a window's top edge and she grabs it instead of falling, and moves with it.
const HAND_Y = 152; // her hands, in DIP from the top of the pet window, in the carried pose
const GRAB = 45;    // how far from the edge (DIP, up or down) still counts as grabbing it
let hang = null, hangTimer = null;
function stopHang() { hang = null; clearInterval(hangTimer); hangTimer = null; }
const frameDip = (w) => { const f = w.frame?.w ? w.frame : w; return dipRect({ x: f.x, y: f.y, w: f.w, h: f.h }); };
ipcMain.handle('hang-on', async () => {
  stopHang(); stopFollow(); perch = null;
  const b = ui.win.getBounds();
  const hx = b.x + W / 2, hy = b.y + HAND_Y;
  const r = await win32.visibleWindows();
  if (!r.ok) return null;
  for (const it of r.windows) { // top to bottom
    if (OWN_PROC.test(it.proc || '') || !it.hwnd) continue;
    const f = frameDip(it);
    if (hx < f.x || hx > f.x + f.width) continue;
    if (!it.zoomed && f.width >= 200 && Math.abs(f.y - hy) <= GRAB) {
      const x = Math.max(f.x + 40, Math.min(f.x + f.width - 40, hx));
      ui.win.setPosition(Math.round(x - W / 2), Math.round(f.y - HAND_Y));
      hang = { hwnd: it.hwnd, x: f.x, y: f.y, w: f.width };
      hangTimer = setInterval(followHang, 250);
      return { x: f.x, y: f.y, w: f.width, hwnd: it.hwnd };
    }
    if (hy > f.y && hy < f.y + f.height) return null; // a window is in front of that spot: no edge to grab there
  }
  return null;
});
// Move with the window she holds; let go if it closes, minimizes or maximizes.
async function followHang() {
  if (!hang) return;
  const h = hang;
  const i = await win32.windowInfo(h.hwnd);
  if (hang !== h) return;
  if (!i.ok || i.minimized || i.zoomed) { if (process.env.PET_SELFTEST_HANG) console.log('[hang] window gone, letting go'); stopHang(); if (ui.win && !ui.win.isDestroyed()) ui.win.webContents.send('hang-lost'); return; }
  const f = frameDip(i);
  if (f.x !== h.x || f.y !== h.y) {
    const b = ui.win.getBounds();
    ui.win.setPosition(Math.round(b.x + f.x - h.x), Math.round(b.y + f.y - h.y));
    h.x = f.x; h.y = f.y; if (process.env.PET_SELFTEST_HANG) console.log('[hang] followed to', ui.win.getBounds().x, ui.win.getBounds().y);
  }
  h.w = f.width;
}
ipcMain.handle('hang-off', () => { const was = hang ? { x: hang.x, y: hang.y, w: hang.w } : null; stopHang(); return was; });

// The window the user is in, in DIP, with what she's allowed to do to it.
ipcMain.handle('foreground', async () => {
  const f = await foregroundShared();
  if (!f.ok || f.minimized || !f.w || !f.h) return null;
  const r = dipRect(f);
  const d = screen.getDisplayMatching(r);
  const own = f.proc && OWN_PROC.test(f.proc);
  const fullscreen = r.x <= d.bounds.x && r.y <= d.bounds.y && r.width >= d.bounds.width && r.height >= d.bounds.height;
  return { hwnd: f.hwnd, x: r.x, y: r.y, w: r.width, h: r.height, maximized: !!f.zoomed, fullscreen, own,
    browser: BROWSERS.test(f.proc || ''), proc: f.proc };
});

// Hop so her feet land on (fx, fy) in DIP, along an arc. perchRange keeps later walking on that ledge.
function hopTo(fx, fy, ms = 700, perchRange = null) {
  const { win } = ui;
  stopFollow();
  const b = win.getBounds();
  const from = { x: b.x, y: b.y }, to = { x: Math.round(fx - W / 2), y: Math.round(fy - FEET) };
  const lift = Math.min(160, 60 + Math.abs(to.y - from.y) * 0.3);
  const t0 = Date.now();
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ms), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      win.setPosition(Math.round(from.x + (to.x - from.x) * e), Math.round(from.y + (to.y - from.y) * e - Math.sin(k * Math.PI) * lift));
      if (k >= 1) { clearInterval(iv); perch = perchRange; if (perchRange?.hwnd) startFollow(perchRange.hwnd); resolve(true); }
    }, 16);
  });
}
ipcMain.handle('hop-to', (_e, fx, fy, perchRange) => hopTo(fx, fy, 700, perchRange));
// Hop along the taskbar so her feet land at x = fx (DIP).
ipcMain.handle('hop-ground', (_e, fx) => {
  const b = ui.win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  const x = Math.max(workArea.x + W * 0.25, Math.min(workArea.x + workArea.width - W * 0.25, fx));
  return hopTo(x, workArea.y + workArea.height - (H - FEET), 650, null);
});
ipcMain.handle('hop-down', () => {
  const b = ui.win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  return hopTo(b.x + W / 2, workArea.y + workArea.height - (H - FEET), 650, null);
});
// Let go mid-air: fall straight down onto the taskbar (accelerating, no arc). Resolves true if she fell at all.
ipcMain.handle('fall', () => {
  const { win } = ui;
  const b = win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  const toY = workArea.y + workArea.height - H;
  perch = null; stopHang(); stopFollow();
  if (toY - b.y < 12) return false;
  const ms = Math.min(700, 160 + Math.sqrt(toY - b.y) * 14), t0 = Date.now();
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ms);
      win.setPosition(b.x, Math.round(b.y + (toY - b.y) * k * k));
      if (k >= 1) { clearInterval(iv); resolve(true); }
    }, 16);
  });
});

// Walking: move sideways, stay inside the screen the pet is on (or on the ledge she's on). Returns -1/1 when an edge is hit.
ipcMain.handle('walk', (_e, dx) => {
  const b = ui.win.getBounds();
  const { workArea } = screen.getDisplayMatching(b);
  let minX = workArea.x - W * 0.25, maxX = workArea.x + workArea.width - W * 0.75;
  if (perch) { minX = Math.max(minX, perch.minX - W / 2); maxX = Math.min(maxX, perch.maxX - W / 2); }
  // Outside the limits (walking back in from past the screen edge): allowed, just never further out.
  const nx = Math.max(Math.min(minX, b.x), Math.min(Math.max(maxX, b.x), b.x + dx));
  ui.win.setPosition(Math.round(nx), b.y);
  return nx <= minX ? -1 : nx >= maxX ? 1 : 0;
});

// Harmless pranks. Each checks what's in front first; none types, clicks or closes anything.
ipcMain.handle('mischief', async (_e, kind) => {
  const f = await win32.foreground();
  if (!f.ok) return false;
  const b = ui.win.getBounds();
  if (kind === 'tab') {
    if (!BROWSERS.test(f.proc || '')) return false;
    await win32.ctrlTab();
    return true;
  }
  if (kind === 'nudge') { // tug the window a little toward her
    if (f.zoomed || f.minimized || OWN_OR_DESKTOP.test(f.proc || '')) return false;
    const petPx = screen.dipToScreenPoint({ x: b.x + W / 2, y: b.y + FEET });
    const dir = Math.sign(petPx.x - (f.x + f.w / 2)) || 1;
    for (let i = 1; i <= 12; i++) { await win32.moveWindow(f.hwnd, f.x + dir * i * 6, f.y); await sleep(30); }
    return true;
  }
  if (kind === 'cursor') { // drag the mouse pointer over to her hand
    const c = screen.getCursorScreenPoint();
    const target = { x: b.x + W / 2 + (Math.random() < 0.5 ? -40 : 40), y: b.y + H * 0.55 };
    for (let i = 1; i <= 20; i++) {
      const p = screen.dipToScreenPoint({ x: c.x + (target.x - c.x) * (i / 20), y: c.y + (target.y - c.y) * (i / 20) });
      await win32.setCursor(p.x, p.y); await sleep(25);
    }
    return true;
  }
  return false;
});

// Picked up off a window (pointer.js): stop riding along with it.
ipcMain.on('perch-off', () => { perch = null; stopFollow(); });
