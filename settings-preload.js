const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('settings', {
  load: () => ipcRenderer.invoke('settings-load'),
  save: (patch, keys) => ipcRenderer.invoke('settings-save', patch, keys),
  testVoice: (character, voice) => ipcRenderer.invoke('settings-test-voice', character, voice),
  openLink: (url) => ipcRenderer.invoke('settings-open-link', url),
});
