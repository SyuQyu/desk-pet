const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('pet', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  setIgnoreMouse: (ignore) => ipcRenderer.send('set-ignore-mouse', ignore),
  drag: (dx, dy) => ipcRenderer.send('drag', { dx, dy }),
  walk: (dx) => ipcRenderer.invoke('walk', dx),
  chat: (text) => ipcRenderer.invoke('chat', text),
  tts: (text, lang) => ipcRenderer.invoke('tts', text, lang),
  stt: (buf, mime) => ipcRenderer.invoke('stt', buf, mime),
  onVoiceToggle: (fn) => ipcRenderer.on('voice-toggle', () => fn()),
  onSetSpeak: (fn) => ipcRenderer.on('set-speak', (_e, on) => fn(on)),
  chatFocus: (on) => ipcRenderer.send('chat-focus', on),
  onCursor: (fn) => ipcRenderer.on('cursor', (_e, c) => fn(c)),
  onOpenChat: (fn) => ipcRenderer.on('open-chat', () => fn()),
  onSetWalk: (fn) => ipcRenderer.on('set-walk', (_e, on) => fn(on)),
  onConfirm: (fn) => ipcRenderer.on('confirm', (_e, q) => fn(q)),
  confirmReply: (id, yes) => ipcRenderer.send('confirm-reply', id, yes),
  onRemind: (fn) => ipcRenderer.on('remind', (_e, t) => fn(t)),
  onSelftestChat: (fn) => ipcRenderer.on('selftest-chat', (_e, t) => fn(t)),
});
