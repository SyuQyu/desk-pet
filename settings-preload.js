const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  load: () => ipcRenderer.invoke('settings-load'),
  save: (patch, keys) => ipcRenderer.invoke('settings-save', patch, keys),
  testVoice: (character, voice) => ipcRenderer.invoke('settings-test-voice', character, voice),
  waState: () => ipcRenderer.invoke('wa-state'),
  waConnect: () => ipcRenderer.invoke('wa-connect'),
  waLogout: () => ipcRenderer.invoke('wa-logout'),
  onWaState: (fn) => ipcRenderer.on('wa-state', (_e, s) => fn(s)),
  briefingNow: () => ipcRenderer.invoke('briefing-now'),
  openLink: (url) => ipcRenderer.invoke('settings-open-link', url),
  memoryList: () => ipcRenderer.invoke('memory-list'),
  memoryDelete: (id) => ipcRenderer.invoke('memory-delete', id),
  memoryClear: () => ipcRenderer.invoke('memory-clear'),
  habitsOpen: () => ipcRenderer.invoke('habits-open'),
  habitsDelete: () => ipcRenderer.invoke('habits-delete'),
});
