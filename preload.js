'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch) => (cb) => {
  const fn = (_e, data) => cb(data);
  ipcRenderer.on(ch, fn);
  return () => ipcRenderer.removeListener(ch, fn);
};
const invoke = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);

contextBridge.exposeInMainWorld('lumen', {
  getLibrary: invoke('library:get'),
  rescan: invoke('library:rescan'),
  launch: invoke('game:launch'),
  openFolder: invoke('game:folder'),
  openStore: invoke('game:store'),
  openProperties: invoke('game:properties'),
  uninstall: invoke('game:uninstall'),
  validate: invoke('game:validate'),
  openSteamDownloads: invoke('steam:downloads'),
  addCustom: invoke('custom:add'),
  renameCustom: invoke('custom:rename'),
  removeCustom: invoke('custom:remove'),
  setArt: invoke('art:set'),
  resetArt: invoke('art:reset'),
  findArt: invoke('art:find'),
  pasteArt: invoke('art:paste'),
  webArt: invoke('art:web'),
  getSettings: invoke('settings:get'),
  setSettings: invoke('settings:set'),
  getActivity: invoke('activity:get'),
  resetActivity: invoke('activity:reset'),
  getDownloads: invoke('downloads:get'),
  getCaptures: invoke('captures:get'),
  showCapture: invoke('captures:open'),
  getStats: invoke('stats:get'),
  openDataFolder: invoke('app:dataFolder'),
  restart: invoke('app:restart'),
  info: invoke('app:info'),
  updateStatus: invoke('update:status'),
  checkUpdate: invoke('update:check'),
  downloadUpdate: invoke('update:download'),
  installUpdate: invoke('update:install'),
  onUpdate: on('update:status'),
  minimize: () => ipcRenderer.send('win:min'),
  maximize: () => ipcRenderer.send('win:max'),
  close: () => ipcRenderer.send('win:close'),
  onWinState: on('win:state'),
  onLibrary: on('library:updated'),
  onRunning: on('game:running'),
  onStopped: on('game:stopped'),
  onDownloads: on('downloads:changed'),
  onDownloadDone: on('downloads:finished'),
  onBack: on('nav:back'),
  onToast: on('toast'),
});
