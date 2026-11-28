// Electron main process: window creation and the file-system bridge.
// The renderer stays identical to the web build; everything platform
// specific goes through the IPC API below.

const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');

const OPEN_FILTERS = [
  // Victory blobs have no extension at all — accept everything and detect
  // the format from the bytes.
  { name: 'All files', extensions: ['*'] }
];

let win = null;

function createWindow() {
  if (app.isPackaged) Menu.setApplicationMenu(null);

  win = new BrowserWindow({
    width: 1560,
    height: 980,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0b0716',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
}

// ------------------------------------------------------------- bridge

ipcMain.handle('viceforge:pickFile', async () => {
  const result = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: OPEN_FILTERS
  });
  if (result.canceled || !result.filePaths.length) return null;
  const filePath = result.filePaths[0];
  return { name: path.basename(filePath), path: filePath };
});

ipcMain.handle('viceforge:readFile', async (_event, filePath) => {
  const bytes = await fsp.readFile(filePath);
  // Structured clone of a Buffer becomes a Uint8Array in the renderer.
  return bytes;
});

ipcMain.handle('viceforge:saveFile', async (_event, defaultName, bytes) => {
  const result = await dialog.showSaveDialog(win, { defaultPath: defaultName });
  if (result.canceled || !result.filePath) return false;
  // The save dialog already asked about overwriting an existing file.
  await fsp.writeFile(result.filePath, Buffer.from(bytes));
  return true;
});

ipcMain.handle('viceforge:pickDirectory', async () => {
  const result = await dialog.showOpenDialog(win, {
    properties: ['openDirectory']
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

ipcMain.handle('viceforge:listVersions', async (_event, dirPath) => {
  try {
    const entries = await fsp.readdir(dirPath, { withFileTypes: true });
    return entries
      .filter(e => e.isDirectory() && /^v[1-9]\d*$/.test(e.name))
      .map(e => e.name)
      .sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
  } catch {
    return [];
  }
});

// Write a whole version folder atomically enough: stage in a temp dir, then
// rename into place (rename fails if the destination exists — good).
ipcMain.handle('viceforge:writeVictoryVersion', async (_event, slotDir, { versionName, files }) => {
  const stage = await fsp.mkdtemp(path.join(path.dirname(slotDir), '.viceforge-'));
  const target = path.join(slotDir, versionName);
  try {
    const staged = path.join(stage, versionName);
    await fsp.mkdir(staged, { recursive: true });
    for (const [name, bytes] of Object.entries(files)) {
      await fsp.writeFile(path.join(staged, name), Buffer.from(bytes), { flag: 'wx' });
    }
    // Verify what we wrote before publishing it.
    for (const [name, bytes] of Object.entries(files)) {
      const back = await fsp.readFile(path.join(staged, name));
      if (!back.equals(Buffer.from(bytes))) {
        throw new Error('Staged verification failed for ' + name + '.');
      }
    }
    await fsp.rename(staged, target);
    return versionName;
  } finally {
    await fsp.rm(stage, { recursive: true, force: true });
  }
});

// Detect a Victory version folder around an opened file: the parent must
// hold a manifest; the file is the data blob (possibly renamed, e.g. a
// backup). Returns names, the companion 296-byte header and both paths.
ipcMain.handle('viceforge:readSlotContext', async (_event, filePath) => {
  try {
    const dir = path.dirname(filePath);
    const manifestPath = path.join(dir, 'manifest');
    if (!fs.existsSync(manifestPath)) return null;
    const headPath = fs.existsSync(path.join(dir, '1')) ? path.join(dir, '1') : null;
    if (!headPath) return null;
    const manifestBytes = await fsp.readFile(manifestPath);
    const names = [];
    for (let at = 0; at < manifestBytes.length;) {
      const n = manifestBytes.readUInt32LE(at); at += 4;
      names.push(manifestBytes.subarray(at, at + n).toString('utf8')); at += n;
    }
    const head = await fsp.readFile(headPath);
    return {
      names,
      head,
      versionDir: dir,
      slotDir: path.dirname(dir)
    };
  } catch {
    return null;
  }
});

app.whenReady().then(createWindow);
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
