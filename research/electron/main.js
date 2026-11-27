// SPDX-License-Identifier: Apache-2.0
// Electron shell for the GTA VI save editor.
//
// The renderer is the same index.html the browser uses. This process only
// provides the file system access that a desktop build needs, through the
// preload bridge.
'use strict';

const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const path = require('node:path');
const storyCodec = require('../vendor/storysave/lib/story.cjs');
const TITLE_IMAGE = 'D:/Games/game_scarlett/game_scarlett_master.exe';
let storyCipher = null;
function codec() {
  if (!storyCipher) storyCipher = storyCodec.codec(TITLE_IMAGE);
  return storyCipher;
}

const DEFAULT_ROOT =
  'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a';

// The root is remembered between runs so the editor opens where the player
// left it.
const settingsPath = path.join(app.getPath('userData'), 'settings.json');

async function readSettings() {
  try {
    return JSON.parse(await fs.readFile(settingsPath, 'utf8'));
  } catch {
    return {};
  }
}

async function writeSettings(settings) {
  await fs.mkdir(path.dirname(settingsPath), { recursive: true });
  await fs.writeFile(settingsPath, JSON.stringify(settings, null, 2));
}

let saveRoot = DEFAULT_ROOT;

async function resolveRoot() {
  const settings = await readSettings();
  saveRoot = settings.saveRoot || process.env.GTA_SAVE_ROOT || DEFAULT_ROOT;
  try {
    await fs.access(saveRoot);
  } catch {
    saveRoot = DEFAULT_ROOT;
  }
}

function resolveInside(root, relative) {
  const target = path.resolve(root, String(relative).replace(/^[/\\]+/, ''));
  const base = path.resolve(root);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error('The path leaves the save folder.');
  }
  return target;
}

async function walk(root, prefix, out) {
  let entries;
  try {
    entries = await fs.readdir(path.join(root, prefix), { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const relative = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.isDirectory()) {
      out.directories.push(relative);
      await walk(root, relative, out);
    } else if (entry.isFile()) {
      const stats = await fs.stat(path.join(root, relative));
      out.files.push({ path: relative, name: entry.name, size: stats.size });
    }
  }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1440,
    height: 940,
    backgroundColor: '#0c0f14',
    title: 'GTA VI Save Editor',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  window.loadFile(path.join(__dirname, '..', 'index.html'));
  window.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: 'deny' };
  });
}

ipcMain.handle('gta:describe', async () => ({ name: saveRoot, kind: 'directory' }));
ipcMain.handle('gta:list', async () => {
  const out = { directories: [], files: [] };
  await walk(saveRoot, '', out);
  return out;
});
ipcMain.handle('gta:read', async (_event, relative) => {
  const buffer = await fs.readFile(resolveInside(saveRoot, relative));
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
});
ipcMain.handle('gta:write', async (_event, relative, bytes) => {
  const target = resolveInside(saveRoot, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, Buffer.from(bytes));
});
ipcMain.handle('gta:ensureDir', async (_event, relative) => {
  await fs.mkdir(resolveInside(saveRoot, relative), { recursive: true });
});
ipcMain.handle('gta:remove', async (_event, relative) => {
  await fs.rm(resolveInside(saveRoot, relative), { force: true });
});
// Real story values: decode a raw SARC blob offline with the image codec.
ipcMain.handle('gta:storyInspect', async (_event, relative) => {
  const opened = storyCodec.openStory(fsSync.readFileSync(resolveInside(saveRoot, relative)), codec());
  return { relative, meta: opened.meta, fields: opened.mapping.fields,
    bindings: opened.mapping.bindings, states: opened.mapping.states };
});
ipcMain.handle('gta:storyEdit', async (_event, relative, fields, outRelative) => {
  const file = resolveInside(saveRoot, relative);
  const original = fsSync.readFileSync(file);
  const opened = storyCodec.openStory(original, codec());
  const result = storyCodec.rebuild(original, codec(), opened, { fields: fields || {} });
  const target = outRelative ? resolveInside(saveRoot, outRelative) : file;
  fsSync.writeFileSync(target, result.data);
  const after = storyCodec.openStory(fsSync.readFileSync(target), codec());
  return { changes: result.changes, meta: after.meta, fields: after.mapping.fields,
    bindings: after.mapping.bindings, path: outRelative || relative };
});
ipcMain.handle('gta:chooseRoot', async () => {
  const result = await dialog.showOpenDialog({
    title: 'Choose the GTA VI save folder',
    properties: ['openDirectory'],
    defaultPath: saveRoot
  });
  if (result.canceled || !result.filePaths.length) return null;
  saveRoot = result.filePaths[0];
  await writeSettings(Object.assign(await readSettings(), { saveRoot }));
  return saveRoot;
});

app.whenReady().then(async () => {
  await resolveRoot();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
