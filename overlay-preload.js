'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('overlay', {
  onSample: (cb) => ipcRenderer.on('fps', (_e, d) => cb(d)),
  onConfig: (cb) => ipcRenderer.on('overlay:config', (_e, d) => cb(d)),
});
