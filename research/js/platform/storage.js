// SPDX-License-Identifier: Apache-2.0
// Storage platform adapter.
//
// The editor runs in three environments and hides the differences behind one
// small file system interface:
//
//   electron - a preload bridge (window.gtaBridge) that talks to Node's fs.
//              This is the target for the packaged desktop build.
//   fsa      - the File System Access API. The player picks the save folder
//              once and the editor can read and write inside it.
//   files    - a plain directory <input>. Read only. Edits are offered as a
//              download that the player copies over the original file.
//
// Every implementation exposes the same methods: list, readFile, writeFile
// and ensureDir, all using forward slash separated paths relative to the
// chosen save root.
(function (GTA) {
  'use strict';

  function splitPath(path) {
    return String(path).split('/').filter(part => part && part !== '.');
  }

  // ---------------------------------------------------------------- Electron

  function electronAdapter(bridge) {
    return {
      mode: 'electron',
      writable: true,
      label: 'Electron',
      async chooseRoot() {
        if (typeof bridge.chooseRoot !== 'function') return null;
        return bridge.chooseRoot();
      },
      async list() {
        return bridge.list();
      },
      async readFile(path) {
        return new Uint8Array(await bridge.readFile(path));
      },
      async writeFile(path, bytes) {
        await bridge.writeFile(path, bytes);
      },
      async ensureDir(path) {
        await bridge.ensureDir(path);
      },
      async removeFile(path) {
        await bridge.removeFile(path);
      },
      async describe() {
        return bridge.describe();
      }
    };
  }

  // ------------------------------------------------------- File System Access

  function fsaAdapter(directoryHandle) {
    async function resolve(parts, create) {
      let handle = directoryHandle;
      for (let i = 0; i < parts.length - 1; i++) {
        handle = await handle.getDirectoryHandle(parts[i], { create: !!create });
      }
      return handle;
    }

    async function walk(handle, prefix, out) {
      for await (const [name, entry] of handle.entries()) {
        const path = prefix ? prefix + '/' + name : name;
        if (entry.kind === 'directory') {
          out.directories.push(path);
          await walk(entry, path, out);
        } else {
          const file = await entry.getFile();
          out.files.push({ path, name, size: file.size });
        }
      }
    }

    return {
      mode: 'fsa',
      writable: true,
      label: 'Local folder',
      async list() {
        const out = { directories: [], files: [] };
        await walk(directoryHandle, '', out);
        return out;
      },
      async readFile(path) {
        const parts = splitPath(path);
        const dir = await resolve(parts, false);
        const file = await dir.getFileHandle(parts[parts.length - 1]);
        const blob = await file.getFile();
        return new Uint8Array(await blob.arrayBuffer());
      },
      async writeFile(path, bytes) {
        const parts = splitPath(path);
        const dir = await resolve(parts, true);
        const handle = await dir.getFileHandle(parts[parts.length - 1], { create: true });
        const writable = await handle.createWritable();
        await writable.write(bytes);
        await writable.close();
      },
      async ensureDir(path) {
        const parts = splitPath(path);
        if (!parts.length) return;
        await resolve(parts, true);
      },
      async removeFile(path) {
        const parts = splitPath(path);
        const dir = await resolve(parts, false);
        await dir.removeEntry(parts[parts.length - 1]);
      },
      async describe() {
        return { name: directoryHandle.name, kind: 'directory' };
      }
    };
  }

  // ------------------------------------------------------------- File inputs

  function filesAdapter(fileList) {
    const files = new Map();
    for (const file of fileList) {
      // webkitRelativePath is "<folder>/<sub>/<file>"; strip the first segment
      // so the paths are relative to the picked folder.
      const relative = (file.webkitRelativePath || file.name).split('/').slice(1).join('/');
      files.set(relative, file);
    }
    return {
      mode: 'files',
      writable: false,
      label: 'Read only files',
      async list() {
        const out = { directories: [], files: [] };
        for (const [path, file] of files) {
          out.files.push({ path, name: path.split('/').pop(), size: file.size });
        }
        return out;
      },
      async readFile(path) {
        const file = files.get(path);
        if (!file) throw new Error('Missing file ' + path);
        return new Uint8Array(await file.arrayBuffer());
      },
      async writeFile() {
        throw new Error('This browser mode cannot write files. Use the download button to export the edited block.');
      },
      async ensureDir() {},
      async removeFile() {
        throw new Error('This browser mode cannot remove files.');
      },
      async describe() {
        return { name: 'read only', kind: 'files' };
      }
    };
  }

  // ------------------------------------------------------------------ Public

  const storage = {
    adapter: null,

    capabilities() {
      if (!storage.adapter) return { mode: 'none', writable: false, label: 'No folder opened' };
      return {
        mode: storage.adapter.mode,
        writable: storage.adapter.writable,
        label: storage.adapter.label
      };
    },

    /** Electron bridge, when the page runs inside the desktop shell. */
    bridge() {
      return window.gtaBridge && typeof window.gtaBridge.list === 'function' ? window.gtaBridge : null;
    },

    supportsDirectoryPicker() {
      return typeof window.showDirectoryPicker === 'function';
    },

    async openDirectory() {
      const bridge = storage.bridge();
      if (bridge) {
        storage.adapter = electronAdapter(bridge);
        return storage.adapter;
      }
      if (!storage.supportsDirectoryPicker()) {
        const error = new Error(
          'This browser cannot open a folder directly. Use the file picker instead, or open the app in Chrome or Edge.'
        );
        error.code = 'GTA_NO_DIRECTORY_ACCESS';
        throw error;
      }
      const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
      storage.adapter = fsaAdapter(handle);
      return storage.adapter;
    },

    async openFiles(fileList) {
      if (storage.bridge()) {
        storage.adapter = electronAdapter(storage.bridge());
        return storage.adapter;
      }
      storage.adapter = filesAdapter(fileList);
      return storage.adapter;
    },

    /** Ask the platform for a different save folder. */
    async chooseRoot() {
      if (!storage.adapter || typeof storage.adapter.chooseRoot !== 'function') return null;
      return storage.adapter.chooseRoot();
    },

    use(adapter) {
      storage.adapter = adapter;
      return adapter;
    },

    async list() {
      if (!storage.adapter) throw new Error('Open a save folder first.');
      return storage.adapter.list();
    },

    async readFile(path) {
      if (!storage.adapter) throw new Error('Open a save folder first.');
      return storage.adapter.readFile(path);
    },

    async writeFile(path, bytes) {
      if (!storage.adapter) throw new Error('Open a save folder first.');
      return storage.adapter.writeFile(path, bytes);
    },

    async ensureDir(path) {
      if (!storage.adapter) throw new Error('Open a save folder first.');
      return storage.adapter.ensureDir(path);
    },

    async removeFile(path) {
      if (!storage.adapter) throw new Error('Open a save folder first.');
      return storage.adapter.removeFile(path);
    },

    async describe() {
      if (!storage.adapter) return null;
      return storage.adapter.describe();
    },

    download(name, bytes, mime) {
      const blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = name;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }
  };

  GTA.storage = storage;
})(window.GTA);
