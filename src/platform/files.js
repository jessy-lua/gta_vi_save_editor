// Platform file access. The renderer never imports node:fs directly — it
// talks to whichever backend is present:
//   Electron → window.viceforge bridge (dialog + fs, exposed by preload)
//   Web      → File System Access API where available, downloads otherwise

const bridge = typeof window !== 'undefined' ? window.viceforge : null;
const canUseFsApi = typeof window !== 'undefined' && 'showOpenFilePicker' in window;

export const platform = bridge ? 'electron' : canUseFsApi ? 'web-fs-api' : 'web-download';

export const hasDirectSave = platform === 'electron' || canUseFsApi;

/** Pick one file to open. Returns { name, bytes } or null. */
export async function openFile(accept = []) {
  if (bridge) {
    const picked = await bridge.pickFile(accept);
    if (!picked) return null;
    return { name: picked.name, bytes: await bridge.readFile(picked.path) };
  }
  if (canUseFsApi) {
    try {
      const [handle] = await window.showOpenFilePicker({
        types: accept.length ? [{ description: 'Save files', accept: { 'application/octet-stream': accept } }] : undefined,
        excludeAcceptAllOption: false
      });
      const file = await handle.getFile();
      return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()), handle };
    } catch {
      return null; // user cancelled
    }
  }
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    if (accept.length) input.accept = accept.join(',');
    input.onchange = () => {
      const file = input.files[0];
      if (!file) return resolve(null);
      file.arrayBuffer().then(buffer => resolve({ name: file.name, bytes: new Uint8Array(buffer) }));
    };
    input.click();
  });
}

/**
 * Pick a directory (used when writing a native Victory version folder from
 * the browser). Returns a directory handle or null.
 */
export async function pickDirectory() {
  if (bridge) return bridge.pickDirectory();
  if (canUseFsApi) {
    try {
      return await window.showDirectoryPicker({ mode: 'readwrite' });
    } catch {
      return null;
    }
  }
  return null;
}

/** Save bytes as a file. In Electron this is a real Save dialog. */
export async function saveFile(defaultName, bytes) {
  if (bridge) return bridge.saveFile(defaultName, bytes);
  if (canUseFsApi) {
    try {
      const handle = await window.showSaveFilePicker({ suggestedName: defaultName });
      const writable = await handle.createWritable();
      await writable.write(bytes);
      await writable.close();
      return true;
    } catch {
      return false;
    }
  }
  download(defaultName, bytes);
  return true;
}

/** Fallback download (Firefox/Safari). */
export function download(name, bytes) {
  const blob = new Blob([bytes], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Write a Victory version folder. In Electron, `dirPath` is the slot folder
 * and the app creates `vN+1` beside the latest version. In the browser the
 * caller passes a directory handle (PermissionSync granted) and files are
 * created inside it.
 */
export async function writeVictoryVersion(slotFolder, versionFiles) {
  if (bridge) return bridge.writeVictoryVersion(slotFolder, versionFiles);
  // Web: directory handle path
  const dir = slotFolder; // FileSystemDirectoryHandle
  const versionDir = await dir.getDirectoryHandle(versionFiles.versionName, { create: true });
  for (const [name, bytes] of Object.entries(versionFiles.files)) {
    const fileHandle = await versionDir.getFileHandle(name, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(bytes);
    await writable.close();
  }
  return `${versionFiles.versionName}`;
}

/** Electron: list version folders of a slot directory. */
export async function listVersions(slotFolder) {
  if (bridge) return bridge.listVersions(slotFolder);
  return null; // browser callers use handles instead
}

/**
 * Electron: when the opened file sits inside a Victory version folder
 * (`vN/0`, `vN/1`, `vN/manifest` — or a renamed blob like `0__BACKUP`),
 * return the slot context { names, head, slotDir, versionDir } so saves can
 * write a fresh vN+1 with the full blob pair. Web returns null.
 */
export async function detectVictoryContext(filePath) {
  if (!bridge) return null;
  return bridge.readSlotContext(filePath);
}
