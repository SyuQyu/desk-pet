// The other character's window (main/friend.js) runs the same page as the pet's own, with this in place of preload.js:
// the same names, but hers to use are only her own window and what the pet asks of her. No chat, microphone, voice or
// tools. Everything that isn't listed answers "nothing" (scripts/test-friend.js checks that no name is missing).
const { contextBridge, ipcRenderer } = require('electron');

const ASKS = ['foreground', 'hopTo', 'hopDown', 'hangOn', 'hangOff', 'mischief', 'hopGround', 'videoWindow', 'around', 'targetWindow', 'peekStart', 'peekEnd', 'chatStream', 'tts', 'stt',
  'kwsStart', 'kwsEnd', 'selftestWakeAudio', 'clipRun', 'friendCmd'];
const TELLS = ['perchOff', 'saveOutfit', 'activityDone', 'chatCancel', 'kwsAudio', 'kwsStop', 'chatFocus', 'confirmReply', 'meetingPart', 'meetingEnd',
  'onHangLost', 'onPerchLost', 'onPeekLost', 'onActivity', 'onChatAck', 'onChatDelta', 'onKwsHit', 'onVoiceToggle', 'onSetSpeak', 'onSetWake', 'onOpenChat', 'onSetWalk', 'onConfirm', 'onWaSay', 'onStatus',
  'onRemind', 'onRemoteNote', 'onNudge', 'onBriefing', 'onFocusState', 'onFocusSay', 'onClipMenu', 'onSelftestChat', 'onFriend'];
const api = {
  getConfig: () => ipcRenderer.invoke('friend-config'),
  focusState: async () => ({ phase: 'off' }),
  setIgnoreMouse: (ignore) => ipcRenderer.send('friend-ignore', ignore),
  drag: (dx, dy) => ipcRenderer.send('friend-drag', { dx, dy }),
  walk: (dx) => ipcRenderer.invoke('friend-walk', dx),
  fall: () => ipcRenderer.invoke('friend-fall'),
  onCursor: (fn) => ipcRenderer.on('cursor', (_e, c) => fn(c)),
  onView: (fn) => ipcRenderer.on('pet-view', (_e, v) => fn(v)),
  petState: (p) => { if (p?.poke) ipcRenderer.send('friend-poked'); },
  onCmd: (fn) => ipcRenderer.on('friend-cmd', (_e, c) => fn(c)),
  ready: () => ipcRenderer.send('friend-ready'),
};
for (const n of ASKS) api[n] = async () => null;
for (const n of TELLS) api[n] = () => {};
contextBridge.exposeInMainWorld('pet', api);
