// SPDX-License-Identifier: Apache-2.0
// A small ZIP reader and writer.
//
// The decoded Xbox save that a decoder such as GarlicSaves produces is a ZIP
// archive. The editor reads it, edits the JSAV story block inside it and
// writes it back with every other entry untouched.
//
// Reading accepts stored and deflated entries. Writing always stores entries
// uncompressed, which every unzip tool understands and which keeps the
// rebuild deterministic.
(function (GTA) {
  'use strict';

  const MAX_ARCHIVE = 64 * 1024 * 1024;
  const MAX_ENTRY = 32 * 1024 * 1024;

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  async function inflateRaw(bytes) {
    if (typeof DecompressionStream !== 'function') {
      const error = new Error('This browser cannot decompress ZIP entries.');
      error.code = 'GTA_ZIP_NO_DECOMPRESS';
      throw error;
    }
    const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > MAX_ENTRY) {
        await reader.cancel();
        const error = new Error('A ZIP entry expands beyond the allowed size.');
        error.code = 'GTA_ZIP_ENTRY_LIMIT';
        throw error;
      }
      chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
      out.set(chunk, at);
      at += chunk.length;
    }
    return out;
  }

  /**
   * Read every entry of a ZIP archive.
   * Returns a Map of name -> bytes.
   */
  async function readZip(data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    if (bytes.length < 22 || bytes.length > MAX_ARCHIVE) {
      const error = new Error('The archive size is not supported.');
      error.code = 'GTA_ZIP_SIZE';
      throw error;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65535); at--) {
      if (view.getUint32(at, true) === 0x06054b50) { eocd = at; break; }
    }
    if (eocd < 0 || view.getUint16(eocd + 4, true) || view.getUint16(eocd + 6, true)) {
      const error = new Error('The archive directory is not supported.');
      error.code = 'GTA_ZIP_DIRECTORY';
      throw error;
    }
    const count = view.getUint16(eocd + 10, true);
    const directoryBytes = view.getUint32(eocd + 12, true);
    const directoryStart = view.getUint32(eocd + 16, true);
    if (count < 1 || count > 4096 || directoryStart + directoryBytes > eocd) {
      const error = new Error('The archive directory is invalid.');
      error.code = 'GTA_ZIP_DIRECTORY';
      throw error;
    }
    const files = new Map();
    let at = directoryStart;
    for (let index = 0; index < count; index++) {
      if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) {
        const error = new Error('A ZIP entry is invalid.');
        error.code = 'GTA_ZIP_ENTRY';
        throw error;
      }
      const flags = view.getUint16(at + 8, true);
      const method = view.getUint16(at + 10, true);
      const expectedCrc = view.getUint32(at + 16, true);
      const compressed = view.getUint32(at + 20, true);
      const size = view.getUint32(at + 24, true);
      const nameLength = view.getUint16(at + 28, true);
      const extraLength = view.getUint16(at + 30, true);
      const commentLength = view.getUint16(at + 32, true);
      const localStart = view.getUint32(at + 42, true);
      const next = at + 46 + nameLength + extraLength + commentLength;
      if (next > bytes.length || (flags & 1) || ![0, 8].includes(method) ||
          size > MAX_ENTRY || compressed > MAX_ENTRY) {
        const error = new Error('A ZIP entry is not supported.');
        error.code = 'GTA_ZIP_ENTRY';
        throw error;
      }
      const name = GTA.bytes.text(bytes.subarray(at + 46, at + 46 + nameLength));
      if (!name || name.includes('\\') || name.startsWith('/') ||
          name.split('/').some(part => !part || part === '.' || part === '..') || files.has(name)) {
        const error = new Error('A ZIP path is invalid.');
        error.code = 'GTA_ZIP_PATH';
        throw error;
      }
      if (localStart + 30 > bytes.length || view.getUint32(localStart, true) !== 0x04034b50) {
        const error = new Error('A ZIP local entry is missing.');
        error.code = 'GTA_ZIP_ENTRY';
        throw error;
      }
      const localNameLength = view.getUint16(localStart + 26, true);
      const localExtraLength = view.getUint16(localStart + 28, true);
      if (GTA.bytes.text(bytes.subarray(localStart + 30, localStart + 30 + localNameLength)) !== name) {
        const error = new Error('The ZIP entry names disagree.');
        error.code = 'GTA_ZIP_ENTRY';
        throw error;
      }
      const dataStart = localStart + 30 + localNameLength + localExtraLength;
      if (dataStart + compressed > directoryStart) {
        const error = new Error('A ZIP entry reaches past the directory.');
        error.code = 'GTA_ZIP_ENTRY';
        throw error;
      }
      let content = bytes.subarray(dataStart, dataStart + compressed);
      if (method === 8) content = await inflateRaw(content);
      if (content.length !== size || crc32(content) !== expectedCrc) {
        const error = new Error('A ZIP entry failed its checksum.');
        error.code = 'GTA_ZIP_CHECKSUM';
        throw error;
      }
      files.set(name, content);
      at = next;
    }
    if (at !== directoryStart + directoryBytes) {
      const error = new Error('The archive directory length changed.');
      error.code = 'GTA_ZIP_DIRECTORY';
      throw error;
    }
    return files;
  }

  /**
   * Write a ZIP archive with every entry stored uncompressed.
   */
  function writeZip(files) {
    const entries = [...files].map(([name, data]) => ({
      name: GTA.bytes.utf8(name),
      data,
      crc: crc32(data)
    }));
    if (!entries.length || entries.length > 4096) {
      const error = new Error('The archive has an unsupported number of entries.');
      error.code = 'GTA_ZIP_ENTRIES';
      throw error;
    }
    const localBytes = entries.reduce((total, item) => total + 30 + item.name.length + item.data.length, 0);
    const centralBytes = entries.reduce((total, item) => total + 46 + item.name.length, 0);
    const out = new Uint8Array(localBytes + centralBytes + 22);
    const view = new DataView(out.buffer);
    let at = 0;
    for (const item of entries) {
      item.offset = at;
      view.setUint32(at, 0x04034b50, true);
      view.setUint16(at + 4, 20, true);
      view.setUint32(at + 14, item.crc, true);
      view.setUint32(at + 18, item.data.length, true);
      view.setUint32(at + 22, item.data.length, true);
      view.setUint16(at + 26, item.name.length, true);
      out.set(item.name, at + 30);
      at += 30 + item.name.length;
      out.set(item.data, at);
      at += item.data.length;
    }
    const centralStart = at;
    for (const item of entries) {
      view.setUint32(at, 0x02014b50, true);
      view.setUint16(at + 4, 20, true);
      view.setUint16(at + 6, 20, true);
      view.setUint32(at + 16, item.crc, true);
      view.setUint32(at + 20, item.data.length, true);
      view.setUint32(at + 24, item.data.length, true);
      view.setUint16(at + 28, item.name.length, true);
      view.setUint32(at + 42, item.offset, true);
      out.set(item.name, at + 46);
      at += 46 + item.name.length;
    }
    view.setUint32(at, 0x06054b50, true);
    view.setUint16(at + 8, entries.length, true);
    view.setUint16(at + 10, entries.length, true);
    view.setUint32(at + 12, at - centralStart, true);
    view.setUint32(at + 16, centralStart, true);
    return out;
  }

  /**
   * Find the story slots inside a decoded archive.
   */
  function findStorySlots(files) {
    const slots = [];
    for (const [name, bytes] of files) {
      const match = /^(SARC\d{4})\/Save Game Data$/.exec(name);
      if (!match) continue;
      const isJsav = bytes.length > 4 && GTA.bytes.text(bytes.subarray(0, 4)) === 'JSAV';
      slots.push({ slot: match[1], name, bytes, isJsav });
    }
    return slots.sort((a, b) => a.slot.localeCompare(b.slot));
  }

  GTA.zip = { readZip, writeZip, findStorySlots, crc32 };
})(window.GTA);
