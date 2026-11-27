// SPDX-License-Identifier: Apache-2.0
// The editor shell.
//
// Open index.html directly from disk, pick the folder that holds the Xbox
// connected storage save, and edit it. Nothing leaves the machine: there is no
// network code in this app.
(function (GTA) {
  'use strict';

  const el = GTA.dom.el;
  const clear = GTA.dom.clear;

  const app = {
    names: null,
    containers: [],
    selected: null,
    document: null,
    edits: new Map(),
    profilePatches: new Map(),
    storyPatches: new Map(),
    // Window of the story value list: page start and the value to look for.
    storyView: { from: 0, filter: '' },
    decoded: null,
    decodedChanges: new Map(),
    // Real values decoded from a raw story blob by the local StorySave codec.
    storyRaw: null,
    mode: 'containers',
    view: 'fields',
    search: '',
    onlyChanged: false,
    status: 'Pick a save folder to begin.',
    busy: false,
    backupStamp: null
  };

  // ------------------------------------------------------------------ helpers

  function setStatus(message, tone) {
    app.status = message;
    const node = document.getElementById('status');
    if (!node) return;
    node.textContent = message;
    node.className = 'status' + (tone ? ' ' + tone : '');
  }

  function notice(message, tone) {
    const node = document.getElementById('notice');
    if (!node) return;
    if (!message) {
      node.hidden = true;
      node.textContent = '';
      return;
    }
    node.hidden = false;
    node.className = 'notice ' + (tone || 'info');
    node.textContent = message;
  }

  function fail(cause) {
    const message = cause && cause.message ? cause.message : String(cause);
    notice(message, 'error');
    setStatus(message, 'error');
    if (window.console) window.console.error(cause);
  }

  function labelFor(row) {
    if (!row) return null;
    if (row.label && row.label.label) return row.label;
    return null;
  }

  function displayName(row) {
    const found = labelFor(row);
    if (found) return found.label;
    return row.key;
  }

  function confidenceFor(row) {
    const found = labelFor(row);
    return found ? found.confidence : 'none';
  }

  function isChanged(row) {
    if (app.edits.has(row.pointer)) return true;
    return false;
  }

  function currentValue(row) {
    if (app.edits.has(row.pointer)) return app.edits.get(row.pointer);
    return row.value;
  }

  // ------------------------------------------------------------------ loading

  async function openFolder() {
    try {
      notice('');
      if (GTA.storage.bridge()) {
        // The desktop build already knows the save folder. Offer to change it.
        await GTA.storage.chooseRoot();
        await refreshTree();
        return;
      }
      if (GTA.storage.supportsDirectoryPicker()) {
        await GTA.storage.openDirectory();
      } else {
        const input = document.getElementById('folder-input');
        input.click();
        return;
      }
      await refreshTree();
    } catch (cause) {
      if (cause && cause.name === 'AbortError') return;
      fail(cause);
    }
  }

  async function handleFolderInput(event) {
    const files = event.target.files;
    if (!files || !files.length) return;
    try {
      await GTA.storage.openFiles(files);
      await refreshTree();
    } catch (cause) {
      fail(cause);
    }
  }

  async function refreshTree() {
    try {
      app.busy = true;
      setStatus('Reading save folder...');
      const listing = await GTA.storage.list();
      app.containers = GTA.saveTree.groupContainers(listing.files);
      const description = await GTA.storage.describe();
      const capabilities = GTA.storage.capabilities();
      setStatus(
        app.containers.length
          ? app.containers.length + ' container(s) found · ' + capabilities.label + (description && description.name ? ' · ' + description.name : '')
          : 'No GTA VI containers found in that folder.',
        app.containers.length ? 'ok' : 'warn'
      );
      if (!app.containers.length) {
        notice('No container folder (a name like "Player~0123456789abcdef") was found in the folder you picked.', 'warn');
      }
      renderTree();
      renderContent();
      // Auto select the first container so the app is useful immediately.
      if (app.containers.length && !app.selected) {
        await selectContainer(app.containers[0], app.containers[0].versions[0]);
      }
    } catch (cause) {
      fail(cause);
    } finally {
      app.busy = false;
    }
  }

  async function selectContainer(container, version) {
    try {
      app.busy = true;
      app.mode = 'containers';
      app.selected = { container, version };
      setStatus('Reading ' + container.base + ' ' + version.version + '...');
      app.document = await GTA.saveTree.loadContainer(container, version);
      // A story slot is decoded as soon as it is opened. No extra click needed.
      app.storyRaw = null;
      if (app.document.payloadKind === 'story' && window.gtaBridge
        && window.gtaBridge.storyInspect && app.document.dataBlock
        && app.document.dataBlock.path) {
        try {
          const r = await window.gtaBridge.storyInspect(app.document.dataBlock.path);
          app.storyRaw = { relative: app.document.dataBlock.path, meta: r.meta,
            fields: r.fields, bindings: r.bindings || {}, states: r.states };
        } catch (cause) {
          notice('Story slot could not be decoded: ' + cause.message, 'warn');
        }
      }
      app.edits.clear();
      app.profilePatches.clear();
      app.storyPatches.clear();
      app.storyView = { from: 0, filter: '' };
      app.view = app.document.payloadKind === 'settings' ? 'fields' : 'detail';
      renderTree();
      renderContent();
      setStatus('Loaded ' + container.base + ' ' + version.version + '.', 'ok');
    } catch (cause) {
      fail(cause);
    } finally {
      app.busy = false;
    }
  }

  // ------------------------------------------------------------------ editing

  function setEdit(row, value) {
    if (row.value === value) {
      app.edits.delete(row.pointer);
      return;
    }
    app.edits.set(row.pointer, value);
  }

  function setProfilePatch(offset, value) {
    if (value === null || value === undefined) app.profilePatches.delete(offset);
    else app.profilePatches.set(offset, value);
  }

  // One story value is addressed by its number, which is also the key shown on
  // its row.
  function setStoryPatch(index, value) {
    const key = String(index);
    if (value === null || value === undefined) app.storyPatches.delete(key);
    else app.storyPatches.set(key, { index, hash: GTA.storySlot.hashOf(index), value });
  }

  function changedRows() {
    if (!app.document || !app.document.settings) return [];
    return app.document.settings.rows.filter(row => app.edits.has(row.pointer));
  }

  // ------------------------------------------------------------------ writing

  function backupPathFor(path, stamp) {
    const parts = path.split('/');
    parts.splice(0, 1);
    return 'gta-backups/' + stamp + '/' + parts.join('/');
  }

  async function applyChanges() {
    const document_ = app.document;
    if (!document_ || !document_.dataBlock) {
      notice('Nothing to apply.', 'warn');
      return;
    }
    if (!app.edits.size && !app.profilePatches.size && !app.storyPatches.size) {
      notice('There are no pending changes.', 'warn');
      return;
    }
    if (!GTA.storage.capabilities().writable) {
      notice('This browser mode cannot write files. Use "Export block" to download the edited block and copy it over the original.', 'warn');
      return;
    }
    try {
      app.busy = true;
      setStatus('Rebuilding block...');

      let newPayload;
      if (document_.payloadKind === 'settings') {
        const edits = [...app.edits.entries()].map(([pointer, value]) => ({ pointer, value }));
        const result = GTA.jsonSource.applyEdits(document_.settings.text, edits);
        newPayload = GTA.bytes.utf8(result.text);
      } else if (document_.payloadKind === 'profile') {
        newPayload = document_.profile.payload;
        for (const [offset, value] of app.profilePatches) {
          newPayload = GTA.profile.patchU32(newPayload, offset, value);
        }
      } else if (document_.payloadKind === 'story') {
        // Expand the packed body, patch the symbols, pack it back. The result
        // has the same byte length, so the container keeps its size fields.
        newPayload = GTA.storySlot.applyPatches(
          document_.story.payload,
          [...app.storyPatches.values()]
        );
      } else {
        notice('This block kind cannot be edited here.', 'warn');
        return;
      }

      const newBlock = GTA.asav.replacePayload(document_.dataBlock.bytes, newPayload);

      // The game signs the data block with the "Save Game Header" block.
      // Both hashes in that header have to be rebuilt, otherwise the game
      // rejects the save on the next load.
      const headerBlock = document_.headerBlock;
      const hasHeader = !!(headerBlock && headerBlock.bytes.length === GTA.signature.HEADER_SIZE);
      const newHeader = hasHeader ? GTA.signature.resign(headerBlock.bytes, newBlock) : null;

      // Back up the original block before anything is written.
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      app.backupStamp = stamp;
      const backupPath = backupPathFor(document_.dataBlock.path, stamp);
      const backupFolder = backupPath.split('/').slice(0, -1).join('/');
      await GTA.storage.ensureDir(backupFolder);
      await GTA.storage.writeFile(backupPath, document_.dataBlock.bytes);
      if (hasHeader) {
        await GTA.storage.writeFile(backupPathFor(headerBlock.path, stamp), headerBlock.bytes);
      }
      setStatus('Backup written to ' + backupFolder + ' ...');

      await GTA.storage.writeFile(document_.dataBlock.path, newBlock);

      // Verify what actually landed on disk.
      const readBack = await GTA.storage.readFile(document_.dataBlock.path);
      if (!GTA.bytes.equal(readBack, newBlock)) {
        throw new Error('The block on disk does not match the block that was written.');
      }
      const verified = GTA.asav.parseAsav(readBack);
      if (verified.payload.length !== newPayload.length) {
        throw new Error('The written block has an unexpected payload length.');
      }

      if (hasHeader) {
        await GTA.storage.writeFile(headerBlock.path, newHeader);
        const headerBack = await GTA.storage.readFile(headerBlock.path);
        if (!GTA.bytes.equal(headerBack, newHeader)) {
          throw new Error('The header block on disk does not match the header that was written.');
        }
        const signed = GTA.signature.verify(headerBack, readBack);
        if (!signed.ok) {
          throw new Error('The rebuilt save signature does not verify.');
        }
      }

      app.edits.clear();
      app.profilePatches.clear();
      app.storyPatches.clear();
      await selectContainer(document_.container, document_.version);
      notice(
        'Applied ' + 'changes' + ' to ' + document_.dataBlock.path +
          (hasHeader ? ' and rebuilt the save signature.' : '.') +
          ' A backup was kept in ' + backupFolder + '.',
        'ok'
      );
      setStatus('Changes applied.', 'ok');
    } catch (cause) {
      fail(cause);
    } finally {
      app.busy = false;
    }
  }

  async function exportBlock() {
    const document_ = app.document;
    if (!document_ || !document_.dataBlock) return;
    try {
      let bytes = document_.dataBlock.bytes;
      let changed = false;
      let name = document_.dataBlock.name.replace(/[^A-Za-z0-9._-]+/g, '_') + '-' + document_.container.base + '.bin';
      if (document_.payloadKind === 'settings' && app.edits.size) {
        const edits = [...app.edits.entries()].map(([pointer, value]) => ({ pointer, value }));
        const result = GTA.jsonSource.applyEdits(document_.settings.text, edits);
        bytes = GTA.asav.replacePayload(bytes, GTA.bytes.utf8(result.text));
        changed = true;
      } else if (document_.payloadKind === 'profile' && app.profilePatches.size) {
        let payload = document_.profile.payload;
        for (const [offset, value] of app.profilePatches) payload = GTA.profile.patchU32(payload, offset, value);
        bytes = GTA.asav.replacePayload(bytes, payload);
        changed = true;
      } else if (document_.payloadKind === 'story' && app.storyPatches.size) {
        const payload = GTA.storySlot.applyPatches(
          document_.story.payload,
          [...app.storyPatches.values()]
        );
        bytes = GTA.asav.replacePayload(bytes, payload);
        changed = true;
      }
      GTA.storage.download(name, bytes);

      // The header block carries the signature, so it has to be exported too.
      const headerBlock = document_.headerBlock;
      const hasHeader = changed && headerBlock && headerBlock.bytes.length === GTA.signature.HEADER_SIZE;
      if (hasHeader) {
        const header = GTA.signature.resign(headerBlock.bytes, bytes);
        const headerName = headerBlock.name.replace(/[^A-Za-z0-9._-]+/g, '_') + '-' + document_.container.base + '.bin';
        GTA.storage.download(headerName, header);
        notice(
          'Downloaded ' + name + ' and ' + headerName +
            '. Copy both over the originals: the header carries the signature the game checks.',
          'ok'
        );
        return;
      }
      notice('Downloaded ' + name + '. Copy it over the original block if you cannot write to the save folder.', 'ok');
    } catch (cause) {
      fail(cause);
    }
  }

  // ----------------------------------------------------------------- backups

  async function listBackups() {
    const listing = await GTA.storage.list();
    const groups = new Map();
    for (const file of listing.files) {
      const parts = file.path.split('/');
      if (parts[0] !== 'gta-backups' || parts.length < 2) continue;
      const stamp = parts[1];
      if (!groups.has(stamp)) groups.set(stamp, []);
      groups.get(stamp).push(file);
    }
    return [...groups.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }

  async function restoreBackup(file) {
    const parts = file.path.split('/');
    const original = parts.slice(2).join('/');
    const bytes = await GTA.storage.readFile(file.path);
    await GTA.storage.writeFile(original, bytes);
    const readBack = await GTA.storage.readFile(original);
    if (!GTA.bytes.equal(readBack, bytes)) throw new Error('The restored file does not match the backup.');
    notice('Restored ' + original + '.', 'ok');
  }

  async function removeBackup(file) {
    await GTA.storage.removeFile(file.path);
    notice('Removed ' + file.path + '.', 'ok');
  }

  // ------------------------------------------------------- decoded save

  async function openDecodedFile(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      notice('');
      app.busy = true;
      setStatus('Reading ' + file.name + '...');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03;
      if (isZip) {
        const files = await GTA.zip.readZip(bytes);
        const slots = GTA.zip.findStorySlots(files);
        if (!slots.length) {
          throw new Error('The archive does not contain a story slot.');
        }
        app.decoded = { kind: 'zip', name: file.name, files, slots, active: slots[0].slot, jsav: null };
      } else {
        app.decoded = { kind: 'dat', name: file.name, bytes, jsav: GTA.jsav.parseJsav(bytes) };
      }
      app.decodedChanges.clear();
      app.mode = 'decoded';
      await loadDecodedSlot();
      renderTree();
      renderContent();
      setStatus('Loaded ' + file.name + '.', 'ok');
    } catch (cause) {
      fail(cause);
    } finally {
      app.busy = false;
    }
  }

  async function loadDecodedSlot() {
    const decoded = app.decoded;
    if (!decoded) return;
    if (decoded.kind === 'dat') {
      decoded.jsav = GTA.jsav.parseJsav(decoded.bytes);
      return;
    }
    const slot = decoded.slots.find(item => item.slot === decoded.active) || decoded.slots[0];
    decoded.active = slot.slot;
    if (!slot.isJsav) {
      decoded.jsav = null;
      return;
    }
    decoded.jsav = GTA.jsav.parseJsav(slot.bytes);
  }

  function decodedRows() {
    const decoded = app.decoded;
    if (!decoded || !decoded.jsav) return [];
    return GTA.jsav.editableFields(decoded.jsav);
  }

  async function exportDecoded() {
    const decoded = app.decoded;
    if (!decoded || !decoded.jsav) {
      notice('This file does not contain a decoded story block.', 'warn');
      return;
    }
    try {
      const changes = Object.fromEntries(app.decodedChanges);
      const edits = GTA.jsav.buildEdits(decoded.jsav, changes);
      if (!edits.length) {
        notice('There are no changes to export.', 'warn');
        return;
      }
      const memory = GTA.jsav.rebuild(decoded.jsav, edits);
      if (decoded.kind === 'dat') {
        GTA.storage.download(decoded.name.replace(/\.[^.]+$/, '') + '-edited.dat', memory);
      } else {
        const files = new Map(decoded.files);
        const slot = decoded.slots.find(item => item.slot === decoded.active);
        files.set(slot.name, memory);
        const archive = GTA.zip.writeZip(files);
        GTA.storage.download(decoded.name.replace(/\.[^.]+$/, '') + '-edited.zip', archive);
      }
      notice('Exported the edited story save. Copy it back into the save folder or import it with your save decoder.', 'ok');
    } catch (cause) {
      fail(cause);
    }
  }

  // ---------------------------------------------------------------- rendering

  function renderTree() {
    const host = clear(document.getElementById('tree'));
    if (!app.containers.length) {
      host.appendChild(el('p', { class: 'empty' }, 'No containers yet.'));
      return;
    }
    for (const container of app.containers) {
      const isOpen = app.selected && app.selected.container.dirName === container.dirName;
      const node = el('div', { class: 'tree-node' + (isOpen ? ' open' : '') }, [
        el('button', {
          class: 'tree-title',
          type: 'button',
          onclick: () => {
            const version = app.selected && app.selected.container.dirName === container.dirName
              ? app.selected.version
              : container.versions[0];
            selectContainer(container, version);
          }
        }, [
          el('span', { class: 'tree-name' }, container.base),
          el('span', { class: 'tree-id' }, container.id)
        ])
      ]);
      const versions = el('div', { class: 'tree-versions' });
      for (const version of container.versions) {
        const active = app.selected && app.selected.container.dirName === container.dirName && app.selected.version.version === version.version;
        versions.appendChild(el('button', {
          class: 'tree-version' + (active ? ' active' : ''),
          type: 'button',
          onclick: () => selectContainer(container, version)
        }, version.version));
      }
      node.appendChild(versions);
      host.appendChild(node);
    }
  }

  function renderHeader(document_) {
    const asav = document_.asav;
    if (!asav) return null;
    const signature = document_.signature;
    return el('div', {}, [
      el('div', { class: 'stat-grid' }, [
        stat('Block kind', asav.kindLabel),
        stat('Name', asav.name || asav.asciiName || '—'),
        stat('Size', GTA.dom.formatBytes(document_.dataBlock.size)),
        stat('Saved', asav.timestampIso ? GTA.dom.formatTime(asav.timestampIso) : '—'),
        stat('Blob id', asav.opaqueId),
        stat('Signature', signature ? (signature.ok ? 'valid' : 'out of date') : 'not present')
      ]),
      el('p', { class: 'manifest-line' }, [
        el('span', { class: 'muted' }, 'Manifest: '),
        el('code', {}, document_.manifestNames.join(' · '))
      ])
    ]);
  }

  function stat(label, value) {
    return el('div', { class: 'stat' }, [
      el('span', { class: 'stat-label' }, label),
      el('strong', { class: 'stat-value', title: String(value) }, String(value))
    ]);
  }

  function renderDecoded() {
    const decoded = app.decoded;
    const host = el('section', { class: 'panel' });

    if (!decoded) {
      host.appendChild(el('p', { class: 'empty' }, 'No decoded save loaded.'));
      return host;
    }

    host.appendChild(el('div', { class: 'panel-title' }, [
      el('h3', {}, decoded.name),
      el('span', { class: 'count' }, decoded.kind === 'zip' ? decoded.slots.length + ' slots' : 'memory.dat')
    ]));

    if (decoded.kind === 'zip' && decoded.slots.length > 1) {
      const picker = el('div', { class: 'toolbar' }, decoded.slots.map(slot => el('button', {
        type: 'button',
        class: 'tab' + (decoded.active === slot.slot ? ' active' : ''),
        onclick: async () => {
          decoded.active = slot.slot;
          app.decodedChanges.clear();
          await loadDecodedSlot();
          renderContent();
        }
      }, slot.slot + (slot.isJsav ? '' : ' (not decoded)'))));
      host.appendChild(picker);
    }

    if (!decoded.jsav) {
      host.appendChild(el('p', { class: 'warning' }, 'This slot is not a decoded JSAV story block, so its fields cannot be listed.'));
      return host;
    }

    const jsav = decoded.jsav;
    host.appendChild(el('div', { class: 'stat-grid' }, [
      stat('Format', 'JSAV v' + jsav.version),
      stat('Code blocks', jsav.codeCount),
      stat('Script blocks', jsav.scriptCount),
      stat('Editable values', decodedRows().length)
    ]));

    const rows = decodedRows();
    if (!rows.length) {
      host.appendChild(el('p', { class: 'empty' }, 'This story save does not contain any labelled numeric field that can be edited safely.'));
      return host;
    }

    const table = el('div', { class: 'rows' });
    for (const row of rows) {
      const key = row.key + '@' + row.blockIndex;
      const changed = app.decodedChanges.has(key);
      const value = changed ? app.decodedChanges.get(key) : row.value;
      table.appendChild(el('div', { class: 'row' + (changed ? ' changed' : '') }, [
        el('div', { class: 'row-label' }, [
          el('strong', {}, row.label),
          el('code', { class: 'hash' }, row.key),
          el('span', { class: 'chip verified' }, 'verified')
        ]),
        el('div', { class: 'row-value' }, [
          el('input', {
            class: 'value number',
            type: 'number',
            step: 'any',
            value: String(value),
            onchange: event => {
              const raw = event.target.value.trim();
              if (!raw) {
                app.decodedChanges.delete(key);
              } else {
                const parsed = Number(raw);
                if (!Number.isFinite(parsed)) {
                  fail(new Error(row.label + ' must be a number.'));
                  return;
                }
                app.decodedChanges.set(key, parsed);
              }
              renderContent();
            }
          })
        ]),
        el('div', { class: 'row-path' }, [
          el('code', {}, row.group + ' block ' + row.blockIndex + ' · token "' + row.token + '"')
        ])
      ]));
    }
    host.appendChild(table);
    host.appendChild(el('p', { class: 'muted' }, 'A value has to fit in the same number of characters as the value it replaces, so the block keeps its length and every offset in the save stays valid.'));
    return host;
  }

  // Real story values, decoded from the raw SARC blob by the Electron codec.
  // The same function is a harmless notice in the plain browser build.
  function renderRawStory() {
    const bridge = window.gtaBridge;
    const box = el('section', { class: 'panel' }, [
      el('div', { class: 'panel-title' }, [
        el('h3', {}, 'Story slot — real values'),
        el('span', { class: 'count' }, 'decoded')
      ])
    ]);
    const bundle = window.StorySave;
    if (!bridge || !bridge.storyInspect) {
      if (!bundle) {
        box.appendChild(el('p', { class: 'muted' },
          'Run the Electron build, or open a page with the bundled StorySave browser codec.'));
        return box;
      }
      // Fully local browser path: provide the title image once, then a slot blob.
      const imageInput = el('input', { class: 'search', type: 'file', accept: '.exe' });
      const slotInput = el('input', { class: 'search', type: 'file' });
      imageInput.addEventListener('change', async () => {
        try {
          const f = imageInput.files && imageInput.files[0];
          if (!f) return;
          app.storyCodec = bundle.createCodec(new Uint8Array(await f.arrayBuffer()));
          notice('Title image loaded: ' + f.name, 'ok');
        } catch (e) { fail(e); }
      });
      slotInput.addEventListener('change', async () => {
        try {
          const f = slotInput.files && slotInput.files[0];
          if (!f) return;
          if (!app.storyCodec) throw new Error('Choose the Xbox title image first.');
          const bytes = new Uint8Array(await f.arrayBuffer());
          const r = bundle.inspect(bytes, app.storyCodec);
          app.storyRaw = { relative: f.name, name: f.name, bytes,
            meta: r.meta, fields: r.fields, bindings: r.bindings, states: r.states };
          notice('Decoded ' + r.meta.slot + ' · cash ' + (r.fields.cash?.value ?? '—')
            + ' · stash ' + (r.fields.stash?.value ?? '—'), 'ok');
          renderContent();
        } catch (e) { fail(e); }
      });
      box.appendChild(el('p', { class: 'muted' },
        'Browser mode: select game_scarlett_master.exe, then a raw SARC slot blob. '
        + 'Decoding, signing and export all happen locally.'));
      box.appendChild(el('div', { class: 'toolbar' }, [
        el('span', {}, 'Title image'), imageInput, el('span', {}, 'Slot blob'), slotInput
      ]));
    } else {
      const initial = app.storyRaw ? app.storyRaw.relative
        : (app.document && app.document.payloadKind === 'story' && app.document.dataBlock
          ? app.document.dataBlock.path : '');
      const input = el('input', { class: 'search', type: 'text', value: initial,
        placeholder: 'SARC0014~…/vNN/0' });
      const decode = async () => {
        try {
          const r = await bridge.storyInspect(input.value.trim());
          app.storyRaw = { relative: input.value.trim(), meta: r.meta, fields: r.fields,
            bindings: r.bindings || {}, states: r.states };
          notice('Decoded ' + r.meta.slot + ' · cash ' + (r.fields.cash?.value ?? '—')
            + ' · stash ' + (r.fields.stash?.value ?? '—'), 'ok');
          renderContent();
        } catch (e) { fail(e); }
      };
      box.appendChild(el('div', { class: 'toolbar' }, [
        input,
        el('button', { type: 'button', class: 'primary', onclick: decode }, 'Decode slot')
      ]));
    }
    if (!app.storyRaw) return box;
    const raw = app.storyRaw;
    box.appendChild(el('p', { class: 'subtitle' },
      raw.meta.slot + ' · ' + raw.meta.title + ' · saved ' + raw.meta.savedUnixSeconds));
    const values = {};
    for (const [name, f] of Object.entries(raw.fields)) {
      const field = el('input', { class: 'search', type: 'number', min: String(f.min),
        max: String(f.max), value: String(f.value) });
      values[name] = field;
      // Show the real stored hash and its resolved name, like any other field.
      const path = (raw.bindings && raw.bindings[name] && raw.bindings[name][0]) || [];
      const key = path.find(x => typeof x === 'string' && /^\$0x[0-9a-f]{8}$/.test(x));
      const found = key && app.names ? app.names.lookup(key) : null;
      box.appendChild(el('div', { class: 'row' }, [
        el('span', { class: 'muted' }, key || name),
        el('span', {}, f.label || (found && found.label) || name),
        el('span', { class: 'muted' }, 'number'),
        field
      ]));
    }
    const out = el('input', { class: 'search', type: 'text', placeholder: 'optional new slot path (vNN/0)' });
    const download = (bytes, name) => {
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
      const link = document.createElement('a');
      link.href = url; link.download = name; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    };
    const apply = async () => {
      try {
        const fields = {};
        for (const [name, node] of Object.entries(values)) {
          const n = Number(node.value);
          if (n !== raw.fields[name].value) fields[name] = n;
        }
        if (!bridge || !bridge.storyInspect) {
          const result = window.StorySave.edit(raw.bytes, app.storyCodec, fields);
          download(result.data, (raw.name || raw.relative) + '.edited.viss');
          notice('Signed save exported · ' + result.changes.length + ' change(s)', 'ok');
        } else {
          const r = await bridge.storyEdit(raw.relative, fields, out.value.trim() || null);
          notice('Wrote ' + r.path + ' · ' + r.changes.length + ' change(s)', 'ok');
          app.storyRaw = { relative: r.path, meta: r.meta, fields: r.fields,
            bindings: r.bindings || {}, states: raw.states };
          renderContent();
        }
      } catch (e) { fail(e); }
    };
    const exportSigned = () => {
      try {
        if (raw.bytes) download(raw.bytes, (raw.name || raw.relative) + '.signed.asav');
        else notice('Use Export in the container view to save this slot.', 'info');
      } catch (e) { fail(e); }
    };
    box.appendChild(out);
    box.appendChild(el('button', { type: 'button', class: 'primary', onclick: apply }, 'Write edited slot'));
    box.appendChild(el('button', { type: 'button', class: 'ghost', onclick: exportSigned }, 'Export signed save'));
    return box;
  }

  function renderContent() {
    const host = clear(document.getElementById('content'));

    if (app.mode === 'decoded') {
      host.appendChild(el('div', { class: 'doc-head' }, [
        el('div', {}, [
          el('p', { class: 'eyebrow' }, 'Decoded story save'),
          el('h2', {}, app.decoded ? app.decoded.name : 'No decoded save'),
          el('p', { class: 'subtitle' }, 'A story slot is encrypted in the save folder. Edit it here from a decoded artifact.')
        ]),
        el('span', { class: 'kind-badge story' }, 'Decoded')
      ]));
      host.appendChild(el('div', { class: 'toolbar' }, [
        el('button', {
          type: 'button',
          class: 'ghost',
          onclick: () => {
            app.mode = 'containers';
            renderTree();
            renderContent();
          }
        }, 'Back to the save folder')
      ]));
      host.appendChild(renderDecoded());
      host.appendChild(renderDecodedChanges());
      return;
    }

    const document_ = app.document;
    if (!document_) {
      host.appendChild(el('div', { class: 'placeholder' }, [
        el('h2', {}, 'No container selected'),
        el('p', {}, 'Open a save folder on the left, then pick a container to inspect it.')
      ]));
      return;
    }

    const header = el('div', { class: 'doc-head' }, [
      el('div', {}, [
        el('p', { class: 'eyebrow' }, document_.container.base + ' · ' + document_.versionLabel),
        el('h2', {}, document_.container.base + ' ' + document_.versionLabel),
        el('p', { class: 'subtitle' }, document_.dataBlock ? document_.dataBlock.path : '')
      ]),
      el('span', { class: 'kind-badge ' + (document_.payloadKind || 'unknown') }, document_.asav ? document_.asav.kindLabel : 'Unknown')
    ]);
    host.appendChild(header);

    const stats = renderHeader(document_);
    if (stats) host.appendChild(stats);

    for (const warning of document_.warnings) {
      host.appendChild(el('p', { class: 'warning' }, warning));
    }

    host.appendChild(renderRawStory());

    if (document_.payloadKind === 'settings') host.appendChild(renderSettings(document_));
    else if (document_.payloadKind === 'profile') host.appendChild(renderProfile(document_));
    else if (document_.payloadKind === 'story' && !app.storyRaw) host.appendChild(renderStory(document_));
    else host.appendChild(renderBlockInfo(document_));

    host.appendChild(renderChanges());
  }

  function renderDecodedChanges() {
    const box = el('section', { class: 'panel changes' }, [
      el('div', { class: 'panel-title' }, [
        el('h3', {}, 'Pending story changes'),
        el('span', { class: 'count' }, String(app.decodedChanges.size))
      ])
    ]);
    if (!app.decodedChanges.size) {
      box.appendChild(el('p', { class: 'muted' }, 'Nothing changed yet.'));
      return box;
    }
    const list = el('div', { class: 'change-list' });
    for (const [key, value] of app.decodedChanges) {
      const hash = key.split('@')[0];
      const label = GTA.fieldNames.SAVE_FIELDS[hash] || hash;
      list.appendChild(el('div', { class: 'change' }, [
        el('code', {}, hash),
        el('span', {}, label),
        el('span', { class: 'change-value' }, '→ ' + value)
      ]));
    }
    box.appendChild(list);
    box.appendChild(el('div', { class: 'raw-actions' }, [
      el('button', { type: 'button', class: 'primary', onclick: exportDecoded }, 'Export edited save')
    ]));
    return box;
  }

  function renderChanges() {
    const changed = changedRows();
    const patches = [...app.profilePatches.entries()];
    const storyPatches = [...app.storyPatches.values()];
    const count = changed.length + patches.length + storyPatches.length;
    const box = el('section', { class: 'panel changes' }, [
      el('div', { class: 'panel-title' }, [
        el('h3', {}, 'Pending changes'),
        el('span', { class: 'count' }, String(count))
      ])
    ]);
    if (!count) {
      box.appendChild(el('p', { class: 'muted' }, 'Nothing changed yet. Edit a value in the table and it will be listed here.'));
      return box;
    }
    const list = el('div', { class: 'change-list' });
    for (const row of changed) {
      list.appendChild(el('div', { class: 'change' }, [
        el('code', {}, row.pointer),
        el('span', {}, displayName(row)),
        el('span', { class: 'change-value' }, JSON.stringify(row.value) + ' → ' + JSON.stringify(app.edits.get(row.pointer)))
      ]));
    }
    for (const [offset, value] of patches) {
      list.appendChild(el('div', { class: 'change' }, [
        el('code', {}, 'offset 0x' + offset.toString(16)),
        el('span', {}, 'Player profile word'),
        el('span', { class: 'change-value' }, '→ ' + value)
      ]));
    }
    for (const patch of storyPatches) {
      list.appendChild(el('div', { class: 'change' }, [
        el('code', {}, patch.hash),
        el('span', {}, 'Story value'),
        el('span', { class: 'change-value' }, '→ ' + patch.value)
      ]));
    }
    box.appendChild(list);
    return box;
  }

  function renderSettings(document_) {
    const wrapper = el('section', { class: 'panel' });
    const toolbar = el('div', { class: 'toolbar' }, [
      el('div', { class: 'tabs' }, [
        tabButton('fields', 'Fields'),
        tabButton('raw', 'Raw JSON')
      ]),
      el('input', {
        class: 'search',
        type: 'search',
        placeholder: 'Search labels, hashes or paths',
        value: app.search,
        oninput: event => {
          app.search = event.target.value;
          renderContent();
        }
      }),
      el('label', { class: 'toggle' }, [
        el('input', {
          type: 'checkbox',
          checked: app.onlyChanged,
          onchange: event => {
            app.onlyChanged = event.target.checked;
            renderContent();
          }
        }),
        el('span', {}, 'Only changed')
      ])
    ]);
    wrapper.appendChild(toolbar);
    wrapper.appendChild(app.view === 'raw' ? renderRawSettings(document_) : renderFieldTable(document_));
    return wrapper;
  }

  function tabButton(id, label) {
    return el('button', {
      type: 'button',
      class: 'tab' + (app.view === id ? ' active' : ''),
      onclick: () => {
        app.view = id;
        renderContent();
      }
    }, label);
  }

  function matches(row) {
    if (app.onlyChanged && !app.edits.has(row.pointer)) return false;
    const query = app.search.trim().toLowerCase();
    if (!query) return true;
    const haystack = [
      displayName(row),
      row.key,
      row.pointer,
      row.group,
      String(row.value)
    ].join(' ').toLowerCase();
    return haystack.includes(query);
  }

  function renderFieldTable(document_) {
    const host = el('div', { class: 'field-host' });
    const groups = document_.settings.groups;
    let shown = 0;
    for (const group of groups) {
      const rows = group.keys.filter(matches);
      if (!rows.length) continue;
      shown += rows.length;
      const section = el('section', { class: 'group' }, [
        el('h4', { class: 'group-title' }, [
          el('span', {}, group.labelPath || 'root'),
          el('span', { class: 'group-count' }, String(rows.length))
        ])
      ]);
      const table = el('div', { class: 'rows' });
      for (const row of rows) table.appendChild(renderRow(row));
      section.appendChild(table);
      host.appendChild(section);
    }
    if (!shown) {
      host.appendChild(el('p', { class: 'empty' }, 'No field matches the current filter.'));
    }
    return host;
  }

  function renderRow(row) {
    const changed = isChanged(row);
    const found = labelFor(row);
    const confidence = confidenceFor(row);
    const value = currentValue(row);

    const labelCell = el('div', { class: 'row-label' }, [
      el('strong', { title: found ? found.label : row.key }, displayName(row)),
      found ? el('code', { class: 'hash' }, row.key) : null,
      found ? el('span', { class: 'chip ' + confidence }, confidence) : null
    ]);

    let editor;
    if (!row.editable) {
      editor = el('span', { class: 'value static' }, JSON.stringify(row.value));
    } else if (row.type === 'boolean') {
      editor = el('input', {
        class: 'value check',
        type: 'checkbox',
        checked: value === true,
        onchange: event => {
          setEdit(row, event.target.checked);
          renderContent();
        }
      });
    } else if (row.type === 'number') {
      editor = el('input', {
        class: 'value number',
        type: 'number',
        step: 'any',
        value: String(value),
        onchange: event => {
          try {
            setEdit(row, GTA.settings.coerce(event.target.value, row.value));
            renderContent();
          } catch (cause) {
            fail(cause);
            renderContent();
          }
        }
      });
    } else {
      editor = el('input', {
        class: 'value text',
        type: 'text',
        value: String(value),
        onchange: event => {
          try {
            setEdit(row, GTA.settings.coerce(event.target.value, row.value));
            renderContent();
          } catch (cause) {
            fail(cause);
            renderContent();
          }
        }
      });
    }

    return el('div', { class: 'row' + (changed ? ' changed' : '') }, [
      labelCell,
      el('div', { class: 'row-value' }, editor),
      el('div', { class: 'row-path' }, [
        el('code', {}, row.pointer),
        el('button', {
          type: 'button',
          class: 'link',
          title: 'Give this field your own name',
          onclick: () => renameField(row)
        }, 'rename')
      ])
    ]);
  }

  function renameField(row) {
    const current = labelFor(row);
    const suggestion = window.prompt('Name for ' + row.key + ':', current ? current.label : '');
    if (suggestion === null) return;
    const name = suggestion.trim();
    app.names.rename(row.key, name);
    if (app.document && app.document.settings) {
      // Re-label the loaded document with the new dictionary.
      const inspected = GTA.settings.inspect(app.document.settings.text, app.names);
      app.document.settings.rows = inspected.rows;
      app.document.settings.groups = inspected.groups;
    }
    renderContent();
  }

  function renderRawSettings(document_) {
    const original = document_.settings.text;
    const textarea = el('textarea', {
      class: 'raw-editor',
      spellcheck: 'false',
      oninput: event => {
        app.rawDraft = event.target.value;
        const info = document.getElementById('raw-info');
        if (info) {
          const draft = app.rawDraft;
          const delta = draft.length - original.length;
          info.textContent = draft.length + ' characters (' + (delta === 0 ? 'same length' : (delta > 0 ? '+' : '') + delta) + ') · original ' + original.length;
          info.className = delta === 0 ? 'raw-info' : 'raw-info warn';
        }
      }
    });
    textarea.value = app.rawDraft !== null && app.rawDraft !== undefined ? app.rawDraft : original;
    const box = el('div', { class: 'raw-host' }, [
      el('p', { class: 'muted' }, 'Direct view of the payload text. The block must keep its exact byte length, so a longer edit is rejected. Use the Fields view for single value changes.'),
      el('p', { class: 'raw-info', id: 'raw-info' }, original.length + ' characters (same length) · original ' + original.length),
      textarea,
      el('div', { class: 'raw-actions' }, [
        el('button', {
          type: 'button',
          onclick: () => {
            app.rawDraft = null;
            renderContent();
          }
        }, 'Reset'),
        el('button', {
          type: 'button',
          class: 'primary',
          onclick: () => applyRaw(original)
        }, 'Apply raw text')
      ])
    ]);
    return box;
  }

  function applyRaw(original) {
    try {
      const draft = app.rawDraft;
      if (draft === null || draft === undefined) {
        notice('The raw editor has no changes.', 'warn');
        return;
      }
      if (draft === original) {
        notice('The raw editor has no changes.', 'warn');
        return;
      }
      if (draft.length !== original.length) {
        // Try to shrink whitespace to reach the original length.
        const shrunk = draft.length > original.length ? shrinkToFit(draft, original.length) : null;
        if (shrunk === null) {
          const error = new Error(
            'The raw text is ' + (draft.length - original.length) + ' characters ' +
            (draft.length > original.length ? 'longer' : 'shorter') +
            ' than the original. The block has to keep its byte length, so the edit cannot be applied.'
          );
          error.code = 'GTA_RAW_LENGTH';
          throw error;
        }
        app.rawDraft = shrunk;
      }
      // Validate before handing it over: the payload must still be the same
      // shape, otherwise the game would read a different settings profile.
      GTA.jsonSource.parseWithSpans(app.rawDraft);
      const before = GTA.jsonSource.parseWithSpans(original);
      const after = GTA.jsonSource.parseWithSpans(app.rawDraft);
      const beforeKeys = new Set(before.nodes.keys());
      for (const key of after.nodes.keys()) {
        if (!beforeKeys.has(key)) {
          const error = new Error('The raw edit adds or removes a field. The editor only changes existing values.');
          error.code = 'GTA_RAW_SHAPE';
          throw error;
        }
      }
      // Convert the raw text into per-field edits so the change list and the
      // backup path stay identical to the normal flow.
      app.edits.clear();
      for (const [key, node] of after.nodes) {
        const beforeNode = before.nodes.get(key);
        if (!beforeNode) continue;
        if (JSON.stringify(beforeNode.value) !== JSON.stringify(node.value)) {
          app.edits.set(node.pointer, node.value);
        }
      }
      app.view = 'fields';
      renderContent();
      notice('Raw edit converted into ' + app.edits.size + ' field change(s). Review them, then apply.', 'ok');
    } catch (cause) {
      fail(cause);
    }
  }

  function shrinkToFit(text, target) {
    let out = text;
    // Remove insignificant whitespace until the text fits.
    for (let at = out.length - 1; at >= 0 && out.length > target; at--) {
      const ch = out[at];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        out = out.slice(0, at) + out.slice(at + 1);
      }
    }
    return out.length === target ? out : null;
  }

  function renderProfile(document_) {
    const profile = document_.profile;
    const rows = profile.entries;
    const host = el('section', { class: 'panel' }, [
      el('div', { class: 'panel-title' }, [
        el('h3', {}, 'Profile property table'),
        el('span', { class: 'count' }, rows.length + ' entries')
      ]),
      el('p', { class: 'muted' }, 'The schema of this block is not published. Values are shown by offset and can be patched in place; the block keeps its byte length.')
    ]);

    const table = el('div', { class: 'rows' });
    for (const entry of rows) {
      const key = 'profile:' + entry.offset;
      const patched = app.profilePatches.has(entry.offset);
      const value = patched ? app.profilePatches.get(entry.offset) : entry.currentTargetValue;
      table.appendChild(el('div', { class: 'row' + (patched ? ' changed' : '') }, [
        el('div', { class: 'row-label' }, [
          el('strong', {}, 'entry ' + entry.index),
          el('code', { class: 'hash' }, 'type 0x' + entry.value.toString(16) + ' → offset 0x' + entry.target.toString(16))
        ]),
        el('div', { class: 'row-value' }, [
          el('input', {
            class: 'value number',
            type: 'number',
            step: 'any',
            value: value === null ? '' : String(value),
            onchange: event => {
              const raw = event.target.value.trim();
              if (!raw) {
                setProfilePatch(entry.offset, null);
              } else {
                const parsed = Number(raw);
                if (!Number.isFinite(parsed)) {
                  fail(new Error('Enter a number.'));
                  return;
                }
                setProfilePatch(entry.offset, parsed);
              }
              renderContent();
            }
          })
        ]),
        el('div', { class: 'row-path' }, [
          el('code', {}, entry.targetInRange ? 'readable' : 'out of range')
        ])
      ]));
    }
    host.appendChild(table);
    host.appendChild(renderProfileHex(profile));
    return host;
  }

  function renderProfileHex(profile) {
    const rows = [];
    const view = new DataView(profile.payload.buffer, profile.payload.byteOffset, profile.payload.byteLength);
    const limit = Math.min(profile.payload.length, 512);
    for (let at = 0; at < limit; at += 16) {
      const cells = [];
      for (let i = 0; i < 16; i++) {
        const index = at + i;
        cells.push(index < limit ? view.getUint8(index).toString(16).padStart(2, '0') : '  ');
      }
      const ascii = [];
      for (let i = 0; i < 16; i++) {
        const index = at + i;
        if (index >= limit) break;
        const byte = view.getUint8(index);
        ascii.push(byte >= 32 && byte <= 126 ? String.fromCharCode(byte) : '.');
      }
      rows.push(el('div', { class: 'hex-row' }, [
        el('span', { class: 'hex-offset' }, at.toString(16).padStart(6, '0')),
        el('span', { class: 'hex-bytes' }, cells.join(' ')),
        el('span', { class: 'hex-ascii' }, ascii.join(''))
      ]));
    }
    return el('details', { class: 'hex' }, [
      el('summary', {}, 'Raw bytes (first ' + limit + ' of ' + profile.payload.length + ')'),
      el('div', { class: 'hex-grid' }, rows)
    ]);
  }

  // How many story values one page of the list holds. A real story body has
  // hundreds of thousands of them, so the list is paginated.
  const STORY_ROWS = 24;

  function renderStory(document_) {
    const story = document_.story;
    const box = el('section', { class: 'panel' }, [
      el('div', { class: 'panel-title' }, [
        el('h3', {}, 'Story values'),
        el('span', { class: 'count' }, GTA.dom.formatBytes(story.size))
      ]),
      el('p', { class: 'warning' }, story.summary),
      el('div', { class: 'stat-grid' }, [
        stat('Values', String(story.count)),
        stat('Stored as', story.status)
      ])
    ]);
    const notes = el('ul', { class: 'notes' });
    for (const note of story.notes) notes.appendChild(el('li', {}, note));
    box.appendChild(notes);
    box.appendChild(storyToolbar(story));
    box.appendChild(storyTable(story));
    box.appendChild(el('p', { class: 'muted' }, 'Export this block to keep a copy, or open a decoded save to get named fields.'));
    return box;
  }

  // A body this long is hard to walk by hand, so the list can be filtered by the
  // number it holds and stepped through page by page.
  function storyToolbar(story) {
    const query = app.storyView.filter.trim();
    const wanted = Number(query);
    const filtering = query !== '' && Number.isFinite(wanted);
    const shown = filtering
      ? GTA.storySlot.matching(story.payload, wanted)
      : GTA.storySlot.total(story.payload);
    const pages = Math.max(1, Math.ceil(shown / STORY_ROWS));
    const page = Math.min(pages, Math.floor(app.storyView.from / STORY_ROWS) + 1);
    const label = filtering ? shown + ' matches · page ' + page + ' of ' + pages
      : 'page ' + page + ' of ' + pages;
    return el('div', { class: 'toolbar' }, [
      el('input', {
        class: 'search',
        type: 'search',
        placeholder: 'Find a value (whole number up to ' + GTA.storySlot.VALUE_MAX + ')',
        value: app.storyView.filter,
        oninput: event => {
          app.storyView.filter = event.target.value;
          app.storyView.from = 0;
          renderContent();
        }
      }),
      el('button', {
        type: 'button',
        class: 'link',
        disabled: page <= 1,
        onclick: () => {
          app.storyView.from = Math.max(0, app.storyView.from - STORY_ROWS);
          renderContent();
        }
      }, 'Previous'),
      el('span', { class: 'muted' }, label),
      el('button', {
        type: 'button',
        class: 'link',
        disabled: page >= pages,
        onclick: () => {
          app.storyView.from = Math.min(app.storyView.from + STORY_ROWS, (pages - 1) * STORY_ROWS);
          renderContent();
        }
      }, 'Next')
    ]);
  }

  function storyTable(story) {
    const rows = GTA.storySlot.values(story.payload, {
      limit: STORY_ROWS,
      from: app.storyView.from,
      filter: app.storyView.filter
    });
    const table = el('div', { class: 'rows' });
    for (const row of rows) table.appendChild(storyRow(row));
    if (!rows.length) {
      table.appendChild(el('p', { class: 'empty' }, 'No value matches this filter.'));
    }
    return table;
  }

  function isStoryChanged(row) {
    return app.storyPatches.has(String(row.index));
  }

  // A story row reads like a field of a decoded save: the address of the number is
  // its key, the row holds one typed value, and a name from the field dictionary is
  // put over the key when one is known for it.
  function storyRow(row) {
    const changed = isStoryChanged(row);
    const found = app.names ? app.names.lookup(row.hash) : null;
    const key = String(row.index);
    const value = app.storyPatches.has(key) ? app.storyPatches.get(key).value : row.value;
    return el('div', { class: 'row' + (changed ? ' changed' : '') }, [
      el('div', { class: 'row-label' }, [
        el('strong', { title: row.hash }, found ? found.label : row.hash),
        found ? el('code', { class: 'hash' }, row.hash) : null,
        found ? el('span', { class: 'chip ' + found.confidence }, found.confidence) : null
      ]),
      el('div', { class: 'row-value' }, el('input', {
        class: 'value number',
        type: 'number',
        min: '0',
        max: String(GTA.storySlot.VALUE_MAX),
        step: '1',
        value: String(value),
        onchange: event => {
          const raw = event.target.value.trim();
          if (!raw) {
            setStoryPatch(row.index, null);
          } else {
            const parsed = Number(raw);
            if (!Number.isFinite(parsed)) {
              fail(new Error('Enter a whole number.'));
              return;
            }
            setStoryPatch(row.index,
              Math.max(0, Math.min(GTA.storySlot.VALUE_MAX, Math.trunc(parsed))));
          }
          renderContent();
        }
      })),
      el('div', { class: 'row-path' }, [
        el('code', {}, row.type + ' · byte 0x' + row.offset.toString(16))
      ])
    ]);
  }

  function renderBlockInfo(document_) {
    return el('section', { class: 'panel' }, [
      el('div', { class: 'panel-title' }, [el('h3', {}, 'Block details'), el('span', { class: 'count' }, document_.blocks.length + ' blocks')]),
      el('div', { class: 'rows' }, document_.blocks.map(block => el('div', { class: 'row' }, [
        el('div', { class: 'row-label' }, [el('strong', {}, block.name), el('code', { class: 'hash' }, block.fileName)]),
        el('div', { class: 'row-value' }, el('span', { class: 'value static' }, GTA.dom.formatBytes(block.size))),
        el('div', { class: 'row-path' }, [el('code', {}, block.path)])
      ])))
    ]);
  }

  async function showBackups() {
    try {
      const groups = await listBackups();
      const host = clear(document.getElementById('modal-body'));
      if (!groups.length) {
        host.appendChild(el('p', { class: 'empty' }, 'No backups yet. Backups are written next to the save when you apply a change.'));
      }
      for (const [stamp, files] of groups) {
        const section = el('section', { class: 'panel backup-group' }, [
          el('div', { class: 'panel-title' }, [el('h3', {}, stamp), el('span', { class: 'count' }, files.length + ' files')])
        ]);
        const list = el('div', { class: 'rows' });
        for (const file of files) {
          list.appendChild(el('div', { class: 'row' }, [
            el('div', { class: 'row-label' }, [el('strong', {}, file.path.split('/').slice(3).join('/'))]),
            el('div', { class: 'row-value' }, el('span', { class: 'value static' }, GTA.dom.formatBytes(file.size))),
            el('div', { class: 'row-path' }, [
              el('button', { type: 'button', class: 'link', onclick: () => restoreBackup(file).catch(fail) }, 'restore'),
              el('button', { type: 'button', class: 'link danger', onclick: () => removeBackup(file).catch(fail) }, 'delete')
            ])
          ]));
        }
        section.appendChild(list);
        host.appendChild(section);
      }
      document.getElementById('modal').hidden = false;
    } catch (cause) {
      fail(cause);
    }
  }

  // -------------------------------------------------------------------- boot

  function bind() {
    document.getElementById('btn-open').addEventListener('click', openFolder);
    document.getElementById('btn-decoded').addEventListener('click', () => {
      document.getElementById('decoded-input').click();
    });
    document.getElementById('decoded-input').addEventListener('change', openDecodedFile);
    document.getElementById('btn-reload').addEventListener('click', () => {
      if (app.mode === 'decoded') {
        notice('The decoded save is a file on disk. Use "Open decoded save" to pick it again.', 'warn');
        return;
      }
      refreshTree().catch(fail);
    });
    document.getElementById('btn-apply').addEventListener('click', () => {
      if (app.mode === 'decoded') exportDecoded();
      else applyChanges();
    });
    document.getElementById('btn-export').addEventListener('click', () => {
      if (app.mode === 'decoded') exportDecoded();
      else exportBlock();
    });
    document.getElementById('btn-backups').addEventListener('click', () => showBackups().catch(fail));
    document.getElementById('folder-input').addEventListener('change', handleFolderInput);
    document.getElementById('modal-close').addEventListener('click', () => {
      document.getElementById('modal').hidden = true;
    });
    document.getElementById('modal').addEventListener('click', event => {
      if (event.target.id === 'modal') document.getElementById('modal').hidden = true;
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') document.getElementById('modal').hidden = true;
    });
  }

  function boot() {
    app.names = GTA.fieldNames.createNames();
    GTA.app = app;
    bind();
    const capabilities = GTA.storage.capabilities();
    const badge = document.getElementById('platform-badge');
    if (GTA.storage.bridge()) {
      badge.textContent = 'Electron';
      badge.className = 'badge electron';
    } else if (GTA.storage.supportsDirectoryPicker()) {
      badge.textContent = 'Browser · folder access';
      badge.className = 'badge browser';
    } else {
      badge.textContent = 'Browser · read only';
      badge.className = 'badge limited';
    }
    setStatus(capabilities.mode === 'none' ? 'Pick a save folder to begin.' : capabilities.label);
    renderTree();
    renderContent();
    // The desktop build points at a known save folder, so open it right away.
    if (GTA.storage.bridge()) {
      GTA.storage.openDirectory()
        .then(() => refreshTree())
        .catch(fail);
    }
  }

  GTA.app = app;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window.GTA);
