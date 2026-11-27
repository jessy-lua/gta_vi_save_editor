// SPDX-License-Identifier: Apache-2.0
// The decoded JSAV story save.
//
// The story slot that a console stores is encrypted. A decoder such as
// GarlicSaves (Xbox) produces the decoded "memory.dat", which is a JSAV file:
// a small directory followed by one JSON document per save block.
//
// This module is adapted from the SaveRift gta-vi plugin
// (src/shared/gta-vi-jsav.mjs and src/shared/gta-vi-stats.mjs, Apache-2.0) so
// the editor reads and writes the same format the plugin already reviewed.
(function (GTA) {
  'use strict';

  const utf8 = new TextDecoder('utf-8', { fatal: true });

  const u32 = (view, at) => view.getUint32(at, true);
  const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const textOf = (bytes, start, end) => utf8.decode(bytes.subarray(start, end));
  const fail = message => { throw new Error('This GTA VI save could not be read: ' + message); };

  // Integers that do not survive a round trip through a double are kept as
  // decimal text so no digit is silently rounded.
  const NUMBER_TOKEN = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

  function parseLosslessJson(text) {
    const replacements = [];
    let previous = 0;
    let hasUnsafeIntegers = false;
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '"') {
        for (i++; i < text.length; i++) {
          if (text[i] === '\\') { i++; continue; }
          if (text[i] === '"') break;
        }
        continue;
      }
      if (text[i] !== '-' && (text[i] < '0' || text[i] > '9')) continue;
      NUMBER_TOKEN.lastIndex = i;
      const match = NUMBER_TOKEN.exec(text);
      if (!match) continue;
      const token = match[0];
      const end = NUMBER_TOKEN.lastIndex;
      const digits = token.replace(/^-/, '');
      const largeInteger = /^\d+$/.test(digits)
        ? digits.length > 16 || (digits.length === 16 && digits > '9007199254740991')
        : Math.abs(Number(token)) > Number.MAX_SAFE_INTEGER;
      if (largeInteger) {
        replacements.push(text.slice(previous, i), JSON.stringify(token));
        previous = end;
        hasUnsafeIntegers = true;
      }
      i = end - 1;
    }
    if (replacements.length) replacements.push(text.slice(previous));
    return { value: JSON.parse(replacements.length ? replacements.join('') : text), hasUnsafeIntegers };
  }

  /**
   * Parse a decoded memory.dat.
   */
  function parseJsav(memory) {
    if (memory.length < 48 || textOf(memory, 0, 4) !== 'JSAV') fail('the file does not start with JSAV');
    const view = viewOf(memory);
    const version = u32(view, 4);
    const codeCount = u32(view, 8);
    const scriptCount = u32(view, 12);
    const count = codeCount + scriptCount;
    if (version !== 3 || count < 1 || count > 4096 || 16 + count * 20 + 8 >= memory.length) {
      fail('the JSAV directory is not supported');
    }
    const start = 16 + count * 20 + 8;
    if (memory.subarray(16 + count * 20, start).some(byte => byte !== 0)) fail('the JSAV directory padding changed');
    let end = memory.length;
    while (end > start && memory[end - 1] === 0) end--;
    if (memory[start] !== 123 || memory[end - 1] !== 125) fail('the JSAV JSON envelope is missing');
    let root;
    try {
      ({ value: root } = parseLosslessJson(textOf(memory, start, end)));
    } catch {
      fail('the JSAV JSON is invalid');
    }
    if (root?.CodeSaveBlocks?.length !== codeCount || root?.ScriptSaveBlocks?.length !== scriptCount) {
      fail('the block counts do not match');
    }

    const blocks = [];
    for (let i = 0; i < count; i++) {
      const p = 16 + i * 20;
      const hash = '$0x' + u32(view, p).toString(16).padStart(8, '0');
      const offset = u32(view, p + 12);
      const length = u32(view, p + 16);
      if (u32(view, p + 4) !== 1 || u32(view, p + 8) !== 0 || !length ||
          offset < start || offset + length > end ||
          (i && offset < blocks[i - 1].offset + blocks[i - 1].length)) {
        fail('the block index is invalid');
      }
      const text = textOf(memory, offset, offset + length);
      let value;
      let hasUnsafeIntegers;
      try {
        ({ value, hasUnsafeIntegers } = parseLosslessJson(text));
      } catch {
        fail('a block contains invalid JSON');
      }
      if (!text.includes(hash) || !value || typeof value !== 'object') fail('a block hash does not match');
      blocks.push({ index: i, group: i < codeCount ? 'Code' : 'Script', hash, offset, length, text, value, hasUnsafeIntegers });
    }

    // Collect the labelled fields.
    const found = new Map();
    function walk(value, path, block, depth) {
      if (!value || typeof value !== 'object' || depth > 40) return;
      for (const [key, child] of Object.entries(value)) {
        const here = path + '/' + key;
        if (GTA.fieldNames.SAVE_FIELDS[key]) {
          const row = found.get(key) || { hash: key, label: GTA.fieldNames.SAVE_FIELDS[key], name: GTA.fieldNames.SAVE_FIELDS[key], values: [] };
          if (row.values.length < 24) row.values.push({ block: block.index, group: block.group, path: here, value: child });
          found.set(key, row);
        }
        if (child && typeof child === 'object') walk(child, here, block, depth + 1);
      }
    }
    for (const block of blocks) walk(block.value, '', block, 0);

    return { memory, version, codeCount, scriptCount, blocks, fields: [...found.values()] };
  }

  /**
   * Locate a hash inside a block and return the numeric token that follows it.
   * The hash has to appear exactly once so an edit cannot hit the wrong place.
   */
  function locateToken(text, hash) {
    const marker = '"' + hash + '":';
    const first = text.indexOf(marker);
    if (first < 0 || text.indexOf(marker, first + marker.length) >= 0) return null;
    const start = first + marker.length;
    const token = /^-?\d+(?:\.\d+)?/.exec(text.slice(start))?.[0];
    return token ? { start, token } : null;
  }

  /**
   * Every labelled numeric field that can be patched without changing the byte
   * length of its block.
   */
  function editableFields(jsav) {
    const rows = [];
    for (const field of jsav.fields || []) {
      for (const sample of field.values || []) {
        if (!Number.isFinite(sample.value)) continue;
        const block = jsav.blocks[sample.block];
        if (!block) continue;
        const found = locateToken(block.text, field.hash);
        if (!found || Number(found.token) !== sample.value) continue;
        rows.push({
          key: field.hash,
          label: field.label,
          blockIndex: sample.block,
          group: sample.group,
          path: sample.path,
          value: sample.value,
          token: found.token
        });
      }
    }
    return rows;
  }

  /**
   * Apply new values to the editable fields.
   * A replacement has to occupy the same number of characters as the token it
   * replaces, so the block keeps its byte length and every offset in the JSAV
   * directory stays valid.
   */
  function buildEdits(jsav, changes) {
    const drafts = new Map();
    for (const row of editableFields(jsav)) {
      const raw = changes?.[row.key + '@' + row.blockIndex];
      if (raw === undefined || raw === null || String(raw).trim() === '') continue;
      const next = Number(raw);
      if (!Number.isFinite(next)) throw new Error(row.label + ' must be a number.');
      if (next === row.value) continue;
      const block = jsav.blocks[row.blockIndex];
      const draft = drafts.get(row.blockIndex) || block.text;
      const found = locateToken(draft, row.key);
      if (!found) throw new Error(row.label + ' could not be located in this story block.');
      const digits = String(next);
      const width = found.token.length;
      let replacement = null;
      if (digits.length === width) replacement = digits;
      else if (width >= digits.length + 2) replacement = next.toFixed(width - digits.length - 1);
      if (!replacement || replacement.length !== width) {
        throw new Error(row.label + ' cannot fit in this save without changing its layout.');
      }
      drafts.set(row.blockIndex, draft.slice(0, found.start) + replacement + draft.slice(found.start + width));
    }
    return [...drafts].map(([blockIndex, draft]) => ({ blockIndex, draft }));
  }

  /**
   * Rebuild the memory.dat with the edited blocks.
   */
  function rebuild(jsav, edits) {
    const memory = new Uint8Array(jsav.memory.length);
    memory.set(jsav.memory);
    const view = viewOf(memory);
    for (const edit of edits) {
      const block = jsav.blocks[edit.blockIndex];
      const bytes = GTA.bytes.utf8(edit.draft);
      if (bytes.length !== block.length) throw new Error('An edited block changed length.');
      memory.set(bytes, block.offset);
    }
    // Re-read the file to prove the result is still a valid JSAV.
    const check = parseJsav(memory);
    for (const edit of edits) {
      if (check.blocks[edit.blockIndex].text !== edit.draft) throw new Error('An edited block did not survive the rebuild.');
    }
    return memory;
  }

  GTA.jsav = { parseJsav, editableFields, buildEdits, rebuild, locateToken };
})(window.GTA);
