// Moving the pet window around: walking along the taskbar, hopping onto the title bar of the window
// you use and back down, falling when let go, and the harmless pranks (mischief).
const { ipcMain, screen } = require('electron');
const win32 = require('../win32');
const { sleep } = require('../util');
const { W, H, FEET, ui } = require('./context');
const { OWN_PROC, OWN_OR_DESKTOP, BROWSERS, foregroundShared, dipRect } = require('./windows');

let perch = null; // { minX, maxX } in DIP while standing on another window's title bar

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
  const b = win.getBounds();
  const from = { x: b.x, y: b.y }, to = { x: Math.round(fx - W / 2), y: Math.round(fy - FEET) };
  const lift = Math.min(160, 60 + Math.abs(to.y - from.y) * 0.3);
  const t0 = Date.now();
  return new Promise((resolve) => {
    const iv = setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / ms), e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      win.setPosition(Math.round(from.x + (to.x - from.x) * e), Math.round(from.y + (to.y - from.y) * e - Math.sin(k * Math.PI) * lift));
      if (k >= 1) { clearInterval(iv); perch = perchRange; resolve(true); }
    }, 16);
  });
}
ipcMain.handle('hop-to', (_e, fx, fy, perchRange) => hopTo(fx, fy, 700, perchRange));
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
  perch = null;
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
  const nx = Math.max(minX, Math.min(maxX, b.x + dx));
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
