const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  platform: process.platform,
  sendNotification: (title, body) => ipcRenderer.send('notify', { title, body }),
  openExternal: (url) => ipcRenderer.send('open-external', url),
  onMulticaEvent: (callback) => {
    ipcRenderer.on('multica-event', (_event, value) => callback(value));
  }
});
