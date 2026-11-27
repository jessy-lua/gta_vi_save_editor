// SPDX-License-Identifier: Apache-2.0
// The bridge between the renderer and the Electron main process.
//
// The renderer talks to this object through the same small file system
// interface the browser build uses, so js/platform/storage.js works unchanged
// in both environments.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gtaBridge', {
  describe: () => ipcRenderer.invoke('gta:describe'),
  list: () => ipcRenderer.invoke('gta:list'),
  readFile: relative => ipcRenderer.invoke('gta:read', relative),
  writeFile: (relative, bytes) => ipcRenderer.invoke('gta:write', relative, bytes),
  ensureDir: relative => ipcRenderer.invoke('gta:ensureDir', relative),
  removeFile: relative => ipcRenderer.invoke('gta:remove', relative),
  storyInspect: relative => ipcRenderer.invoke('gta:storyInspect', relative),
  storyEdit: (relative, fields, outRelative) => ipcRenderer.invoke('gta:storyEdit', relative, fields, outRelative),
  chooseRoot: () => ipcRenderer.invoke('gta:chooseRoot')
});
