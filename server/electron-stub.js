// Server mode runs under plain Node, with no Electron. Modules shared with the desktop app still
// `require('electron')` (for shell.openExternal, app.getPath, ...), so hand them a stand-in.
// Anything that would need a screen does nothing here; server.js blocks the PC-only tools anyway.
const Module = require('module');
const os = require('os');

const noop = () => {};
const stub = {
  app: {
    getPath: () => process.env.DESKPET_DIR || process.cwd(), getVersion: () => require('../package.json').version,
    isPackaged: false, on: noop, whenReady: () => Promise.resolve(), quit: noop,
  },
  shell: { openExternal: async () => {}, openPath: async () => '', showItemInFolder: noop },
  ipcMain: { handle: noop, on: noop },
  BrowserWindow: class {},
  Notification: class { show() {} on() {} static isSupported() { return false; } },
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
  desktopCapturer: { getSources: async () => [] },
  powerMonitor: { on: noop, getSystemIdleTime: () => 0 },
  clipboard: { readText: () => '', writeText: noop },
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? stub : load.call(this, request, ...rest); };
module.exports = { tmp: os.tmpdir() };
