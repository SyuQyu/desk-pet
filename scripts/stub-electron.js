// Preloaded (node --require) by the tests: `require('electron')` would try to download the Electron binary
// under plain node, so hand modules an inert stand-in instead. CI skips the binary download entirely.
const Module = require('module');
const noop = () => {};
const stub = {
  app: { getPath: () => require('os').tmpdir(), getVersion: () => '0.0.0', isPackaged: false, on: noop, whenReady: () => Promise.resolve(), quit: noop },
  shell: { openExternal: async () => {}, openPath: async () => '', showItemInFolder: noop },
  ipcMain: { handle: noop, on: noop }, BrowserWindow: class {}, Notification: class { show() {} on() {} static isSupported() { return false; } },
  screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1920, height: 1080 } }) },
  desktopCapturer: { getSources: async () => [] }, powerMonitor: { on: noop },
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? stub : load.call(this, request, ...rest); };
