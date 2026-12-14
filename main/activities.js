// Things she does on the desktop besides walking about (src/pet/activities.js does them): watching TV (the
// video open on screen, or her own tiny TV), lying on her bed, peeking out from a corner of the screen or from
// behind a window, sitting on a window, glitching. This side finds the windows, places the pet window for a
// peek (and moves it with the window she hides behind), and carries the pet_activity tool's requests over.
const { ipcMain, screen } = require('electron');
const win32 = require('../win32');
const screenLook = require('../screen');
const { W, H, FEET, ui } = require('./context');
const { OWN_PROC, foregroundShared, dipRect } = require('./windows');

// Windows that are probably playing a video: by title (sites, "nonton") or by player.
const VIDEO_TITLE = /youtube|netflix|twitch|vimeo|prime video|disney\+|hotstar|vidio|\bviu\b|iqiyi|wetv|bilibili|crunchyroll|dailymotion|\banime|nonton|\bmovie|\bfilm\b|\bepisode|\beps?\s?\d|\bvlc\b/i;
const VIDEO_PROC = /^(vlc|mpv|potplayer(mini)?(64)?|mpc-hc(64)?|mpc-be(64)?|wmplayer|kodi|plex|jellyfin.*|video\.ui|microsoft\.media\.player|stremio)$/i;
// "Lofi beats - YouTube - Google Chrome" -> "Lofi beats"
const cleanTitle = (t) => String(t || '').replace(/\s+[-–—|]\s+(google chrome|microsoft edge|mozilla firefox|brave|opera|vivaldi|arc)$/i, '')
  .replace(/^\(\d+\)\s*/, '').replace(/\s+[-–—|]\s+(youtube|netflix|twitch|vidio|bilibili)$/i, '').trim().slice(0, 80);

const rectOf = (w) => { const f = w.frame?.w ? w.frame : w; const r = dipRect({ x: f.x, y: f.y, w: f.w, h: f.h }); return { x: r.x, y: r.y, w: r.width, h: r.height }; };
function describe(w, hwnd) {
  const r = rectOf(w);
  const d = screen.getDisplayMatching({ x: r.x, y: r.y, width: r.w, height: r.h }).bounds;
  const fullscreen = r.x <= d.x && r.y <= d.y && r.w >= d.width && r.h >= d.height;
  return { hwnd: hwnd || w.hwnd, ...r, maximized: !!w.zoomed, fullscreen, title: cleanTitle(w.title), proc: w.proc };
}

// The top-most visible window that looks like a video, or null.
async function videoWindow() {
  const r = await win32.visibleWindows();
  if (!r.ok) return null;
  for (const w of r.windows) {
    if (!w.hwnd || OWN_PROC.test(w.proc || '') || (w.w || 0) < 200) continue;
    if (VIDEO_PROC.test(w.proc || '') || VIDEO_TITLE.test(w.title || '')) return describe(w);
  }
  return null;
}
ipcMain.handle('video-window', () => videoWindow());

// The window the user means: the last one they were in before talking to her (her chat box takes the focus).
// need = 'peek' | 'sit': when that one won't do (maximized, too small, no room above it), the top-most
// visible window that will.
const FITS = {
  peek: (t) => !t.maximized && !t.fullscreen && t.h >= 340 && t.w >= 300,
  sit: (t) => !t.maximized && !t.fullscreen && t.w >= 360 && t.y >= 380,
};
async function targetWindow(need) {
  let t = null;
  const f = await foregroundShared();
  if (f.ok && f.hwnd && !OWN_PROC.test(f.proc || '') && !f.minimized && f.w) t = describe(f);
  else {
    const hwnd = screenLook.lastWindow();
    const i = hwnd ? await win32.windowInfo(hwnd) : null;
    if (i?.ok && !i.minimized && i.w) t = describe(i, hwnd);
  }
  if (!need || (t && FITS[need](t))) return t;
  const r = await win32.visibleWindows();
  for (const w of r.ok ? r.windows : []) {
    if (!w.hwnd || OWN_PROC.test(w.proc || '') || /^(explorer|textinputhost|shellexperiencehost|searchhost|startmenuexperiencehost)$/i.test(w.proc || '') || !w.title) continue;
    const d = describe(w);
    if (FITS[need](d)) return d;
  }
  return t;
}
ipcMain.handle('target-window', (_e, need) => targetWindow(need));

// ---------- peeking ----------
// The pet window is put partly past the edge of the screen (or behind a window's edge) and the part of her
// that would be hidden is clipped away in the renderer. `clip` is in the pet window's own px:
// { show: rect } keeps only that rect, { hide: rect } cuts that rect out. `lean` is where her head goes: -1 left, 1 right.
const TOP_HIDE = 380; // peeking down from the top edge: this many px of the pet window are above the screen
let peek = null, peekTimer = null;
function stopPeekFollow() { clearInterval(peekTimer); peekTimer = null; }
ipcMain.handle('peek-start', async (_e, where) => {
  stopPeekFollow();
  const b = ui.win.getBounds();
  const home = peek?.home || { x: b.x, y: b.y };
  const d = screen.getDisplayMatching(b), db = d.bounds, wa = d.workArea;
  let x, y, clip, lean, target = null;
  if (where === 'left' || where === 'right') {
    const OFF = 50; // her centre line this far past the edge: her body is hidden, she bends out to look
    x = where === 'right' ? db.x + db.width + OFF - W / 2 : db.x - OFF - W / 2;
    // Somewhere along the side of the screen, from the bottom corner up to about the middle.
    const feet = wa.y + wa.height - Math.random() * Math.max(0, wa.height * 0.45);
    y = Math.round(Math.max(wa.y + 380 - FEET, feet - FEET));
    lean = where === 'right' ? -1 : 1;
  } else if (where === 'top') {
    x = Math.max(db.x + 40 - W / 2, Math.min(db.x + db.width - 40 - W / 2, b.x));
    y = db.y - TOP_HIDE;
    lean = 0;
  } else {
    target = await targetWindow('peek');
    if (!target || !FITS.peek(target)) return null;
    const roomRight = db.x + db.width - (target.x + target.w), roomLeft = target.x - db.x;
    const side = roomRight >= 140 || roomRight >= roomLeft ? 'right' : 'left';
    const IN = 50; // her centre line this far inside the window's edge
    x = side === 'right' ? target.x + target.w - IN - W / 2 : target.x + IN - W / 2;
    const feet = target.h < 560 ? target.y + target.h - 12 : target.y + 400;
    y = feet - FEET;
    lean = side === 'right' ? 1 : -1;
    where = `window-${side}`;
  }
  x = Math.round(x); y = Math.round(y);
  ui.win.setPosition(x, y);
  clip = target ? { hide: { x: target.x - x, y: target.y - y, w: target.w, h: target.h } }
    : { show: { x: db.x - x, y: db.y - y, w: db.width, h: db.height } };
  peek = { home, hwnd: target?.hwnd || null, tx: target?.x, ty: target?.y };
  if (peek.hwnd) peekTimer = setInterval(followPeek, 300);
  return { where, clip, lean, title: target?.title || null };
});
// Hiding behind a window: move with it; come out when it closes, minimizes or maximizes.
async function followPeek() {
  const p = peek;
  if (!p?.hwnd) return;
  const i = await win32.windowInfo(p.hwnd);
  if (peek !== p) return;
  if (!i.ok || i.minimized || i.zoomed || !i.w) {
    stopPeekFollow();
    if (ui.win && !ui.win.isDestroyed()) ui.win.webContents.send('peek-lost');
    return;
  }
  const r = rectOf(i);
  if (r.x === p.tx && r.y === p.ty) return;
  const b = ui.win.getBounds();
  ui.win.setPosition(Math.round(b.x + r.x - p.tx), Math.round(b.y + r.y - p.ty));
  p.tx = r.x; p.ty = r.y;
}
// Back to where she was before the peek (stay: she was picked up, leave the window where it is).
ipcMain.handle('peek-end', (_e, stay) => {
  stopPeekFollow();
  if (!peek) return false;
  const { home } = peek;
  peek = null;
  if (!stay && ui.win && !ui.win.isDestroyed()) ui.win.setPosition(home.x, home.y);
  return true;
});

// ---------- the pet_activity tool (actions.js) ----------
// Asks the pet page to do it and waits for its one-line answer of what happened.
let seq = 0;
const pending = new Map();
function petActivity(activity, opts = {}) {
  const { win } = ui;
  if (!win || win.isDestroyed()) return Promise.resolve('Failed: the pet window is not open.');
  if (!win.isVisible()) win.showInactive();
  const id = ++seq;
  win.webContents.send('pet-activity', { id, activity, ...opts });
  return new Promise((resolve) => {
    pending.set(id, resolve);
    setTimeout(() => { if (pending.delete(id)) resolve('Failed: she didn\'t answer (the pet window is still loading or busy).'); }, 10000);
  });
}
ipcMain.on('pet-activity-done', (_e, id, text) => {
  const r = pending.get(id);
  if (r) { pending.delete(id); r(String(text || 'Done.')); }
});

module.exports = { petActivity, videoWindow, targetWindow, VIDEO_TITLE, cleanTitle };
