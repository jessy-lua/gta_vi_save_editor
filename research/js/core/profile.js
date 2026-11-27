// SPDX-License-Identifier: Apache-2.0
// The player profile block.
//
// The "Player" container holds a small binary property table rather than JSON.
// Its exact schema is not published, so this module only reports what can be
// read directly from the bytes and never invents meaning: the leading header
// words, the candidate (value, offset) table that follows them, and a raw hex
// view. Every value can still be patched in place.
(function (GTA) {
  'use strict';

  const HEADER_WORDS = 9; // u32 words before the candidate entry table
  const ENTRY_SIZE = 8; // (value, offset) pairs

  function readU32(payload, at) {
    return new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(at, true);
  }

  /**
   * Describe the profile payload.
   */
  function inspect(payload) {
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const header = [];
    for (let i = 0; i < HEADER_WORDS; i++) {
      header.push({ offset: i * 4, value: view.getUint32(i * 4, true) });
    }
    const count = header[0].value;
    const entries = [];
    const tableStart = HEADER_WORDS * 4;
    if (Number.isInteger(count) && count > 0 && count <= 4096 && tableStart + count * ENTRY_SIZE <= payload.length) {
      for (let i = 0; i < count; i++) {
        const at = tableStart + i * ENTRY_SIZE;
        const value = view.getUint32(at, true);
        const target = view.getUint32(at + 4, true);
        entries.push({
          index: i,
          offset: at,
          value,
          target,
          targetInRange: target >= 0 && target + 4 <= payload.length,
          currentTargetValue: target + 4 <= payload.length ? view.getUint32(target, true) : null
        });
      }
    }
    const entropy = GTA.bytes.entropy(payload);
    return {
      payload,
      size: payload.length,
      header,
      entries,
      tableStart,
      entropy,
      notes: [
        'The profile block is a binary property table. Its schema is not published, so values are shown by offset.',
        'Entries pair a small integer with an offset into this block.'
      ]
    };
  }

  /**
   * Write a 32 bit value at an offset. The block length never changes.
   */
  function patchU32(payload, offset, value) {
    if (!Number.isInteger(offset) || offset < 0 || offset + 4 > payload.length) {
      const error = new Error('Offset ' + offset + ' is outside the block.');
      error.code = 'GTA_PATCH_RANGE';
      throw error;
    }
    const out = new Uint8Array(payload.length);
    out.set(payload);
    new DataView(out.buffer, out.byteOffset, out.byteLength).setUint32(offset, value >>> 0, true);
    return out;
  }

  GTA.profile = { inspect, patchU32, HEADER_WORDS, ENTRY_SIZE };
})(window.GTA);
