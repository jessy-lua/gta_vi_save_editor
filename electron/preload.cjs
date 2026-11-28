// Preload: the only bridge between the renderer and Node. Mirrors the
// promises the web platform layer expects under window.viceforge.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('viceforge', {
  pickFile: () => ipcRenderer.invoke('viceforge:pickFile'),
  readFile: filePath => ipcRenderer.invoke('viceforge:readFile', filePath),
  saveFile: (defaultName, bytes) => ipcRenderer.invoke('viceforge:saveFile', defaultName, bytes),
  pickDirectory: () => ipcRenderer.invoke('viceforge:pickDirectory'),
  listVersions: dirPath => ipcRenderer.invoke('viceforge:listVersions', dirPath),
  writeVictoryVersion: (slotDir, plan) => ipcRenderer.invoke('viceforge:writeVictoryVersion', slotDir, plan),
  readSlotContext: filePath => ipcRenderer.invoke('viceforge:readSlotContext', filePath)
});
