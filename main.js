// Desk Pet — main process entry: app lifecycle, start-up order and global hotkeys.
// The pieces live in ./main/:
//   context.js      paths, config, .env keys, sizes, hotkeys, open windows
//   models.js       finding/seeding/downloading models and clips, 'get-config'
//   windows.js      pet + Settings windows, render budget, shared foreground lookup
//   roaming.js      walking, hopping onto windows, falling, mischief
//   activities.js   watching TV, bed, peeking, glitching: windows for them and the pet_activity tool
//   chat.js         chat stream, confirm, reminders, clipboard helper, briefing, habits
//   voice-ipc.js    TTS / STT and the offline wake word
//   connectors.js   WhatsApp, Google, Spotify, Discord
//   tray.js         tray icon and menu
//   meeting.js      recording a meeting for the minutes
//   presence.js     her on the user's Discord profile (lines in presence-lines.js, new ones in presence-daily.js)
//   settings-ipc.js what the Settings window asks for
//   selftest.js     PET_SELFTEST* and PET_METRICS
const { app, ipcMain, globalShortcut, shell, session } = require('electron');
// Room for the built shaders of both characters: with Chromium's default size they were often built again (seconds).
for (const k of ['gpu-program-cache-size-kb', 'gpu-disk-cache-size-kb']) app.commandLine.appendSwitch(k, '49152');
const fs = require('fs');
const brain = require('./brain');
const win32 = require('./win32');
const wa = require('./whatsapp');
const voice = require('./voice');
const briefing = require('./briefing');
const focus = require('./focus');
const screenLook = require('./screen');
const google = require('./google');
const spotify = require('./spotify');
const updater = require('./updater');
const discord = require('./discord');

// One pet at a time: starting it again (e.g. from the Start menu) opens Settings instead.
const SELFTEST = !!(process.env.PET_SELFTEST || process.env.PET_SELFTEST_SETTINGS);
if (!SELFTEST && !app.requestSingleInstanceLock()) app.exit(0); // self-tests may run beside a live copy

const { USER_DIR, ENV_FILE, config, active, applyAutoStart, HOTKEY, VOICE_HOTKEY, CLIP_HOTKEY, ui, toSettings } = require('./main/context');
const { seedFromInstall, fetchMissingModels } = require('./main/models');
const { createWindow, openSettings, openChat, foregroundShared, stopTimers } = require('./main/windows');
require('./main/roaming');
require('./main/activities');
require('./main/around');
const friend = require('./main/friend');
const { actionCtx, clipMenu, startBriefing, startHabits } = require('./main/chat');
require('./main/voice-ipc');
const { waCfg, waStart, waIncoming, googleReminders, focusMusicOffer, discordCfg, discordStart } = require('./main/connectors');
const { createTray, buildTrayMenu } = require('./main/tray');
const meeting = require('./main/meeting');
const presence = require('./main/presence');
require('./main/settings-ipc');
const { runSelftests } = require('./main/selftest');

app.on('second-instance', () => openSettings());

// ---------- focus mode (Pomodoro): see focus.js ----------
let focusTrayTimer = null;
focus.init({
  userDir: USER_DIR,
  config: () => config,
  character: () => config.character,
  emit: (ch, payload) => { if (ui.win && !ui.win.isDestroyed()) { if (ch === 'focus-say') ui.win.showInactive(); ui.win.webContents.send(ch, payload); } },
  confirm: (text, ms) => actionCtx.confirm(text, ms),
  releaseHeld: (msgs) => msgs.forEach(waIncoming),
  foreground: foregroundShared,
  changed: () => {
    if (!ui.tray) return;
    buildTrayMenu();
    clearInterval(focusTrayTimer); // keep the "min left" in the tray fresh while a phase runs
    if (focus.publicState().phase !== 'off') focusTrayTimer = setInterval(buildTrayMenu, 30000);
    focusMusicOffer();
  },
});
ipcMain.handle('focus-state', () => focus.publicState());

app.whenReady().then(() => {
  win32.warmup();
  applyAutoStart();
  brain.init(active(), USER_DIR); // loads .env first: the relay check below needs it
  // With the server set up, WhatsApp lives there (one account, one mind); the pet reaches it through the server.
  if (waCfg().enabled && !process.env.PET_SELFTEST && !require('./main/relay-client').configured()) waStart();
  voice.init(active());
  if (!process.env.PET_SELFTEST) startHabits();
  briefing.init({ getConfig: active, userDir: USER_DIR, brain, whatsapp: wa });
  screenLook.init(() => config, USER_DIR);
  google.init(USER_DIR, { stateChanged: (s) => toSettings('google-state', s) });
  spotify.init(USER_DIR, { stateChanged: (s) => toSettings('spotify-state', s), open: (url) => shell.openExternal(url) });
  googleReminders();
  if (discordCfg().enabled && (!process.env.PET_SELFTEST || process.env.PET_SELFTEST_DISCORD)) discordStart();
  if (!process.env.PET_SELFTEST) require('./main/relay-client').start(); // PC things asked in Discord, via the server
  // Allow the microphone for our own pages only (Settings needs it just to list the mics by name).
  const ours = (wc) => wc === ui.win?.webContents || wc === ui.settingsWin?.webContents;
  // The PC's sound only for the pet's window, only in the moment a meeting recording is started (after a Yes).
  const sound = (wc, perm) => perm === 'display-capture' && wc === ui.win?.webContents && meeting.mayCapture();
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb((perm === 'media' && ours(wc)) || sound(wc, perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm) => (perm === 'media' && ours(wc)) || sound(wc, perm));
  meeting.allowSound();
  if (!process.env.PET_SELFTEST) meeting.resume(); // a recording that was cut off by closing the app
  try { seedFromInstall(); } catch (e) { console.error('[models] copy from install folder failed', e.message); }
  createWindow(); createTray(); friend.start();
  presence.start();
  const { win } = ui;
  win.webContents.once('did-finish-load', () => setTimeout(startBriefing, 6000));
  if (!process.env.PET_SELFTEST || process.env.PET_SELFTEST_FETCH) fetchMissingModels();
  if (!process.env.PET_SELFTEST || process.env.PET_UPDATE_URL) {
    updater.init({
      enabled: () => config.autoUpdate !== false,
      confirm: (text) => { win?.showInactive(); return actionCtx.confirm(text, 120000); },
      say: (text) => { win?.showInactive(); win?.webContents.send('wa-say', text); },
      onState: (s) => toSettings('update-state', s),
    });
  }
  // First run of the installed app: no keys yet, so show Settings where they can be pasted.
  if (app.isPackaged && !process.env.PET_SELFTEST && !process.env.OPENROUTER_API_KEY && !fs.existsSync(ENV_FILE)) openSettings();
  globalShortcut.register(HOTKEY, openChat);
  globalShortcut.register(VOICE_HOTKEY, () => { if (!win.isVisible()) win.show(); win.webContents.send('voice-toggle'); });
  if (!globalShortcut.register(CLIP_HOTKEY, clipMenu)) console.error('[clipboard] hotkey taken:', CLIP_HOTKEY);

  runSelftests();
});
app.on('will-quit', () => { presence.stop(); discord.stop(); google.stopReminders(); spotify.cancelLogin(); globalShortcut.unregisterAll(); win32.stop(); wa.stop(); });
app.on('window-all-closed', () => { stopTimers(); app.quit(); });
