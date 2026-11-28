// The editing session: wraps a loaded save (any representation) with the
// edit list, undo/redo, the changes list and the save/export pipelines.

import {
  detectRepresentation, decodeArchive, encodeArchive, updateSlot,
  validateSlot, buildVictoryVersion, parseManifest
} from '../core/container.js';
import { openStory, rebuild, seal, sideHeader, metadata } from '../core/story.js';
import { openSettings, sealSettings, balanceJsonLength } from '../core/settings.js';
import { parseDocument, patchNumbers } from '../core/jsav.js';
import { parseAsav } from '../core/asav.js';
import { u32 } from '../core/bytes.js';
import { displayName } from '../core/names.js';

const pathKey = path => JSON.stringify(path);
const HISTORY_LIMIT = 100;

/**
 * Open a session from raw bytes. `container` (optional) describes a loaded
 * Victory version folder or .viss archive: { names, head, folder }.
 */
export function createSession({ name, bytes, container = null, codec = null }) {
  const representation = detectRepresentation(bytes);
  const session = (() => {
    switch (representation) {
      case 'archive': {
        const slot = decodeArchive(bytes);
        return createSession({
          name, bytes: slot.data,
          container: { names: slot.names, head: slot.head, folder: container?.folder ?? null },
          codec
        });
      }
      case 'story-asav':
        return storySession(name, bytes, container, codec);
      case 'settings-asav':
        return settingsSession(name, bytes, container);
      case 'player-asav':
        return playerSession(name, bytes, container);
      case 'jsav':
        return jsavSession(name, bytes);
      default:
        throw new Error('This file is not a supported GTA VI save (archive, story slot, settings, player or JSAV).');
    }
  })();
  // Remember how the file arrived so saving stays in the same representation.
  session.sourceRepresentation = representation;
  session.uploadName = name;
  return session;
}

// ------------------------------------------------------------------ story

function storySession(name, bytes, container, codec) {
  if (!codec) throw new Error('The codec is still loading — try again in a moment.');
  const head = container?.head ?? sideHeader(bytes);
  const names = container?.names ?? null;
  const opened = openStory(bytes, codec);
  const edits = new Map(); // id → { id, path?, value, prev, token? }
  const history = makeHistory(edits);

  const session = {
    kind: 'story',
    name,
    bytes,
    head,
    names,
    container,
    meta: opened.meta,
    doc: opened.doc,
    mapping: opened.mapping,
    plain: opened.plain,
    get dirty() { return edits.size > 0; },
    get editCount() { return edits.size; },
    undoDepth: () => history.undoDepth(),
    redoDepth: () => history.redoDepth(),

    /** Schema fields with pending edits overlaid. */
    fields() {
      const out = {};
      for (const [id, f] of Object.entries(opened.mapping.fields)) {
        const edit = edits.get(id);
        out[id] = {
          ...f,
          value: edit ? edit.value : f.value,
          prev: edit ? edit.prev : f.value,
          edited: !!edit
        };
      }
      return out;
    },

    editField(id, value) {
      const f = opened.mapping.fields[id];
      if (!f) throw new Error('Unknown field: ' + id);
      if (!Number.isSafeInteger(value) || value < f.min || value > f.max) {
        throw new Error(`Value outside ${f.min}–${f.max}.`);
      }
      history.push();
      edits.set(id, { id, value, prev: edits.get(id)?.prev ?? f.value });
    },

    // ---- container metadata (title / slot / timestamp), applied on seal
    metaEdit(id) { return edits.get('__meta:' + id)?.value; },

    /** The container facts with pending metadata edits applied (for display). */
    displayMeta() {
      return {
        ...opened.meta,
        title: edits.get('__meta:title')?.value ?? opened.meta.title,
        slot: edits.get('__meta:slot')?.value ?? opened.meta.slot,
        savedUnixSeconds: edits.get('__meta:savedAt')?.value ?? opened.meta.savedUnixSeconds
      };
    },

    editMeta(id, value) {
      const before = {
        title: opened.meta.title,
        slot: opened.meta.slot,
        savedAt: opened.meta.savedUnixSeconds
      }[id];
      if (String(value) === String(before)) {
        if (edits.has('__meta:' + id)) { history.push(); edits.delete('__meta:' + id); }
        return;
      }
      history.push();
      edits.set('__meta:' + id, {
        id: '__meta:' + id, meta: id, value: String(value), prev: String(before)
      });
    },

    /** Numeric path edit from the tree editor. */
    numberAt(path) {
      const token = opened.doc.numbers.get(pathKey(path));
      const edit = edits.get(pathKey(path));
      return { token, edit, value: edit ? edit.value : token?.value };
    },

    editNumber(path, value) {
      const token = opened.doc.numbers.get(pathKey(path));
      if (!token) throw new Error('Not an editable number.');
      if (!Number.isSafeInteger(value) || value < 0) throw new Error('Nonnegative integers only.');
      history.push();
      edits.set(pathKey(path), {
        id: pathKey(path), path, value,
        prev: edits.get(pathKey(path))?.prev ?? token.value,
        token: token.token
      });
    },

    revert(id) {
      if (!edits.has(id)) return;
      history.push();
      edits.delete(id);
    },

    revertAll() {
      if (!edits.size) return;
      history.push();
      edits.clear();
    },

    undo() { return history.undo(); },
    redo() { return history.redo(); },

    changes() {
      return [...edits.values()].map(e => {
        if (e.meta) {
          return { id: e.id, label: { title: 'Title', slot: 'Slot id', savedAt: 'Saved at' }[e.meta], path: null, before: e.prev, after: e.value };
        }
        return {
          id: e.id,
          label: e.id && opened.mapping.fields[e.id] && !e.path ? e.id : null,
          path: e.path ?? null,
          before: e.prev,
          after: e.value
        };
      });
    },

    /**
     * Seal the edits into a new signed story data block. Schema fields go
     * through the planner (cash/stash mirrors); raw numeric paths are
     * patched into the plaintext before sealing; metadata edits rewrite
     * the ASAV header.
     */
    async seal() {
      if (!edits.size) return { data: bytes, head, changes: [] };
      const fields = {};
      const paths = [];
      const meta = {};
      for (const e of edits.values()) {
        if (e.meta) meta[e.meta === 'savedAt' ? 'savedAt' : e.meta] = e.value;
        else if (e.id && opened.mapping.fields[e.id] && !e.path) fields[e.id] = e.value;
        else paths.push({ path: e.path, value: e.value });
      }
      let base = { data: bytes, plain: opened.plain, changes: [] };
      if (Object.keys(fields).length || Object.keys(meta).length) {
        const result = rebuild(bytes, codec, opened, { fields, ...meta });
        base = { data: result.data, plain: result.opened.plain, changes: result.changes };
      }
      if (paths.length) {
        const patched = patchNumbers(parseDocument(base.plain), paths);
        base = { data: seal(base.data.subarray(0, 0x170), patched, codec), plain: patched, changes: session.changes() };
      }
      return { ...base, head: sideHeader(base.data, head) };
    },

    /** Portable .viss archive around the given (or original) data block. */
    exportViss(data = bytes) {
      const slot = updateSlot(
        { names: namesOf(names, metadata(bytes).slot), blobs: [bytes, head], data: bytes, head },
        data);
      return encodeArchive(slot);
    },

    /** Files of a fresh victory version folder around the given block. */
    victoryFiles(data = bytes) {
      const slot = updateSlot(
        { names: namesOf(names, metadata(bytes).slot), blobs: [bytes, head], data: bytes, head },
        data);
      return buildVictoryVersion(slot);
    }
  };
  return session;
}

function namesOf(names, fallbackSlot) {
  return names ?? [fallbackSlot, fallbackSlot, 'Save Game Data', 'Save Game Header'];
}

// ---------------------------------------------------------------- settings

function settingsSession(name, bytes, container) {
  const head = container?.head ?? sideHeader(bytes);
  const names = container?.names ?? null;
  const originalDoc = openSettings(bytes).doc;
  let { doc, block } = openSettings(bytes);
  const edits = new Map(); // id → { id, path, raw, prev }
  const history = makeHistory(edits);
  const fallbackNames = () => [
    block.asciiName || 'SettingsProfileSettings',
    block.asciiName || 'SettingsProfileSettings',
    'Save Game Data', 'Save Game Header'
  ];

  const session = {
    kind: 'settings',
    name,
    bytes,
    head,
    names,
    container,
    block,
    doc,
    meta: {
      slot: names?.[0] ?? block.asciiName,
      title: block.name,
      savedUnixSeconds: String(u32(bytes, 32)),
      completionPercent: null,
      storedBytes: bytes.length - 0x170,
      decodedBytes: bytes.length - 0x170,
      bytes: bytes.length
    },
    get dirty() { return edits.size > 0; },
    get editCount() { return edits.size; },
    undoDepth: () => history.undoDepth(),
    redoDepth: () => history.redoDepth(),

    displayMeta() { return session.meta; },

    node(path) { return doc.node(path); },

    leafAt(path) {
      const node = doc.node(path);
      const edit = edits.get(pathKey(path));
      return { node, raw: edit ? edit.raw : node.raw, edited: !!edit };
    },

    editLeaf(path, raw) {
      const node = doc.node(path);
      if (!node || node.type === 'object') throw new Error('Not an editable leaf.');
      history.push();
      edits.set(pathKey(path), {
        id: pathKey(path), path, raw,
        prev: edits.get(pathKey(path))?.prev ?? node.raw
      });
    },

    revert(id) {
      if (!edits.has(id)) return;
      history.push();
      edits.delete(id);
    },

    revertAll() {
      if (!edits.size) return;
      history.push();
      edits.clear();
      // A raw replacement supersedes token edits; dropping it restores the
      // original document.
      doc = openSettings(bytes).doc;
      session.doc = doc;
    },

    undo() { return history.undo(); },
    redo() { return history.redo(); },

    changes() {
      return [...edits.values()].map(e => ({
        id: e.id,
        path: e.path,
        before: e.prev,
        after: e.raw
      }));
    },

    /** Apply all edits with byte-length balancing and re-sign the header. */
    async seal() {
      if (!edits.size) return { data: bytes, head, changes: [] };
      const raw = edits.get('__raw');
      if (raw) {
        return { ...sealSettings(bytes, head, raw.raw), changes: session.changes() };
      }
      const list = [...edits.values()].map(e => ({ path: e.path, raw: e.raw }));
      const text = doc.apply(list);
      return { ...sealSettings(bytes, head, text), changes: session.changes() };
    },

    /** Replace the whole payload from the raw editor (length balanced). */
    applyRawJson(text) {
      const balanced = balanceJsonLength(text, doc.text);
      history.push();
      edits.clear();
      edits.set('__raw', { id: '__raw', path: null, raw: balanced, prev: doc.text });
      doc = new SettingsDocument(balanced);
      session.doc = doc;
    },

    get rawEditing() { return !!edits.get('__raw'); },

    exportViss(data = bytes) {
      const slot = updateSlot(
        { names: names ?? fallbackNames(), blobs: [bytes, head], data: bytes, head },
        data);
      return encodeArchive(slot);
    },

    victoryFiles(data = bytes) {
      const slot = updateSlot(
        { names: names ?? fallbackNames(), blobs: [bytes, head], data: bytes, head },
        data);
      return buildVictoryVersion(slot);
    }
  };
  return session;
}

// ------------------------------------------------------------------ player

function playerSession(name, bytes, container) {
  const head = container?.head ?? sideHeader(bytes);
  const names = container?.names ?? null;
  const block = parseAsav(bytes);
  const fallbackNames = [block.asciiName || 'Player', block.asciiName || 'Player', 'Save Game Data', 'Save Game Header'];
  return {
    kind: 'player',
    name,
    bytes,
    head,
    names,
    container,
    block,
    meta: {
      slot: names?.[0] ?? fallbackNames[0],
      title: block.name,
      savedUnixSeconds: String(u32(bytes, 32)),
      completionPercent: null,
      storedBytes: bytes.length - 0x170,
      decodedBytes: bytes.length - 0x170,
      bytes: bytes.length
    },
    get dirty() { return false; },
    get editCount() { return 0; },
    undoDepth: () => 0,
    redoDepth: () => 0,
    displayMeta() { return session.meta; },
    fields() { return {}; },
    changes() { return []; },
    async seal() { return { data: bytes, head, changes: [] }; },
    exportViss(data = bytes) {
      return encodeArchive(updateSlot(
        { names: names ?? fallbackNames, blobs: [bytes, head], data: bytes, head }, data));
    },
    victoryFiles(data = bytes) {
      return buildVictoryVersion(updateSlot(
        { names: names ?? fallbackNames, blobs: [bytes, head], data: bytes, head }, data));
    }
  };
}

// ------------------------------------------------------------------- jsav

function jsavSession(name, bytes) {
  const doc = parseDocument(bytes);
  const edits = new Map();
  const history = makeHistory(edits);
  return {
    kind: 'jsav',
    name,
    bytes,
    doc,
    meta: { slot: 'JSAV', title: name, savedUnixSeconds: '0', completionPercent: null },
    get dirty() { return edits.size > 0; },
    get editCount() { return edits.size; },
    undoDepth: () => history.undoDepth(),
    redoDepth: () => history.redoDepth(),
    displayMeta() { return session.meta; },
    numberAt(path) {
      const token = doc.numbers.get(pathKey(path));
      const edit = edits.get(pathKey(path));
      return { token, edit, value: edit ? edit.value : token?.value };
    },
    editNumber(path, value) {
      const token = doc.numbers.get(pathKey(path));
      if (!token) throw new Error('Not an editable number.');
      if (!Number.isSafeInteger(value) || value < 0) throw new Error('Nonnegative integers only.');
      history.push();
      edits.set(pathKey(path), {
        id: pathKey(path), path, value,
        prev: edits.get(pathKey(path))?.prev ?? token.value,
        token: token.token
      });
    },
    revert(id) { if (edits.has(id)) { history.push(); edits.delete(id); } },
    revertAll() { if (edits.size) { history.push(); edits.clear(); } },
    undo() { return history.undo(); },
    redo() { return history.redo(); },
    changes() {
      return [...edits.values()].map(e => ({ id: e.id, path: e.path, before: e.prev, after: e.value }));
    },
    /** Re-encode the edited indexed document. */
    async seal() {
      if (!edits.size) return { data: bytes, changes: [] };
      const paths = [...edits.values()].map(e => ({ path: e.path, value: e.value }));
      return { data: patchNumbers(doc, paths), changes: session.changes() };
    },
    exportViss() {
      throw new Error('A raw JSAV needs its matching story header to become a slot — export the JSAV instead.');
    },
    victoryFiles() {
      throw new Error('A raw JSAV needs its matching story header to become a slot — export the JSAV instead.');
    }
  };
}

// ------------------------------------------------------------ undo history

function makeHistory(edits) {
  const undoStack = [];
  const redoStack = [];
  const snapshot = () => [...edits.values()].map(e => ({ ...e }));
  const restore = entries => {
    edits.clear();
    for (const e of entries) edits.set(e.id, e);
  };
  return {
    undoDepth: () => undoStack.length,
    redoDepth: () => redoStack.length,
    push() {
      undoStack.push(snapshot());
      if (undoStack.length > HISTORY_LIMIT) undoStack.shift();
      redoStack.length = 0;
    },
    undo() {
      if (!undoStack.length) return false;
      redoStack.push(snapshot());
      restore(undoStack.pop());
      return true;
    },
    redo() {
      if (!redoStack.length) return false;
      undoStack.push(snapshot());
      restore(redoStack.pop());
      return true;
    }
  };
}

/** Resolved display label for a hash key (or null). */
export function labelFor(key) {
  return displayName(key);
}

// Keep parseManifest re-exported for consumers that build version lists.
export { parseManifest };
