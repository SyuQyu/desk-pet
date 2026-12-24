// Tray icon and its menu, and switching characters from it.
const { app, Tray, Menu, nativeImage, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const brain = require('../brain');
const voice = require('../voice');
const focus = require('../focus');
const updater = require('../updater');
const { APP_DIR, USER_DIR, config, active, modelsDir, saveConfigKey, applyAutoStart, HOTKEY, VOICE_HOTKEY, CLIP_HOTKEY, ui } = require('./context');
const { openSettings, openChat } = require('./windows');
const { clipMenu } = require('./chat');

function switchCharacter(key) {
  if (key === config.character) return;
  config.character = key;
  saveConfigKey('character', key);
  brain.init(active(), USER_DIR);
  voice.init(active());
  buildTrayMenu();
  ui.win.webContents.reload();
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(APP_DIR, 'build-res', 'tray.png'));
  ui.tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  buildTrayMenu();
  ui.tray.on('click', () => (ui.win.isVisible() ? ui.win.hide() : ui.win.show()));
}

function buildTrayMenu() {
  const { win, tray } = ui;
  const a = active();
  tray.setToolTip(`${a.name} — ${HOTKEY} to chat${focus.tooltip()}`);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `${a.name}`, enabled: false },
    { type: 'separator' },
    { label: 'Character', submenu: Object.entries(config.characters).map(([key, c]) => ({
      label: `${c.name} (${key})`, type: 'radio', checked: key === config.character,
      click: () => switchCharacter(key),
    })) },
    focus.trayItem(),
    ...(require('./meeting').trayItem() ? [require('./meeting').trayItem()] : []),
    ...(require('./friend').trayItem() ? [require('./friend').trayItem()] : []),
    { label: 'Settings…', click: openSettings },
    { label: 'Check for updates', click: () => updater.check(true) },
    { label: `Chat (${HOTKEY})`, click: openChat },
    { label: 'Show / Hide', click: () => (win.isVisible() ? win.hide() : win.show()) },
    { label: 'Always on top', type: 'checkbox', checked: true,
      click: (i) => win.setAlwaysOnTop(i.checked, 'screen-saver') },
    { label: `Clipboard helper (${CLIP_HOTKEY})`, click: clipMenu },
    { label: `Talk by voice (${VOICE_HOTKEY})`, click: () => { win.show(); win.webContents.send('voice-toggle'); } },
    { label: 'Speak replies out loud', type: 'checkbox', checked: config.speak !== false,
      click: (i) => { config.speak = i.checked; win.webContents.send('set-speak', i.checked); } },
    { label: 'Show on my Discord profile', type: 'checkbox', checked: require('./presence').cfg().enabled,
      click: (i) => require('./presence').setEnabled(i.checked) },
    { label: 'Walk around', type: 'checkbox', checked: config.walk !== false,
      click: (i) => win.webContents.send('set-walk', i.checked) },
    { label: 'Start with Windows', type: 'checkbox', checked: !!config.autoStart,
      click: (i) => { config.autoStart = i.checked; saveConfigKey('autoStart', i.checked); applyAutoStart(); } },
    { label: 'Forget conversation', click: () => brain.reset() },
    { label: 'Reload model', click: () => win.webContents.reload() },
    { label: 'Open models folder', click: () => { fs.mkdirSync(modelsDir(), { recursive: true }); shell.openPath(modelsDir()); } },
    { label: 'DevTools', click: () => win.webContents.openDevTools({ mode: 'detach' }) },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

module.exports = { createTray, buildTrayMenu };
