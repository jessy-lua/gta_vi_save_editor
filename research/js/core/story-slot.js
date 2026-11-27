// SPDX-License-Identifier: Apache-2.0
// Story slot values.
//
// A story slot ("SARCxxxx") stores its body packed: every byte of it is a row of
// the table in the executable, so the bytes look random while the numbers in them
// do not. The unpacker (`sub_14560A710`) reads a byte through two rows of that
// table, three reads in a row, and every read is carried by two three bit symbols,
// so a byte holds six numbers between 0 and 63.
//
// This module shows those numbers the way the rest of the editor shows fields: one
// row per number, with the address of the number as its key (`$0x...`, the shape a
// save uses for its keys), its type and its value. An edit writes one number back
// into the byte that holds it, which keeps the block size intact.
(function (GTA) {
  'use strict';

  const ENCRYPTED_ENTROPY = 7.9;

  // Numbers per packed byte and the largest of them: two rows of three reads.
  const VALUES_PER_BYTE = 6;
  const VALUE_MAX = 63;

  // The lanes of the unpacker, in the order their reads come out.
  const LANES = ['low', 'high'];

  // The key of one value: its number in the body, written the way a save writes
  // the hash in front of a field, so the list reads like any other field table.
  function hashOf(index) {
    return '$0x' + index.toString(16).padStart(8, '0');
  }

  function inspect(payload) {
    const entropy = GTA.bytes.entropy(payload);
    const printable = GTA.bytes.printableRatio(payload);
    // A text payload sits around 4 to 6 bits per byte and is almost entirely
    // printable, a table packed body sits at 8.0 with few printable bytes.
    const encrypted = entropy >= ENCRYPTED_ENTROPY && printable < 0.55;
    const count = payload.length * VALUES_PER_BYTE;
    return {
      payload,
      size: payload.length,
      count,
      entropy,
      printable,
      encrypted,
      status: encrypted ? 'packed' : 'unrecognised',
      summary: encrypted
        ? 'Story data is stored packed: every byte of the body holds six numbers, '
          + 'three from each table in the executable. The list below shows them as '
          + count + ' rows, each with its address and value.'
        : 'This story slot uses an unknown encoding. Export it and edit it with a decoder.',
      notes: encrypted
        ? [
            'The address is the place of the number in the body, so it stays the same when the save is edited.',
            'Editing a value changes only its own byte, so the block keeps its size and the game still accepts it.'
          ]
        : []
    };
  }

  function total(payload) {
    return payload.length * VALUES_PER_BYTE;
  }

  // Rows of one packed byte, one per table read, in the order the unpacker emits
  // them: the two rows alternate over the three reads of the byte. The reads are
  // looked up once for all six rows.
  function rowsOf(payload, offset) {
    const reads = GTA.cipher.entriesOf(payload[offset]);
    const out = [];
    for (let slot = 0; slot < 3; slot++) {
      for (let lane = 0; lane < LANES.length; lane++) {
        const index = offset * VALUES_PER_BYTE + slot * LANES.length + lane;
        out.push({
          index,
          hash: hashOf(index),
          offset,
          slot,
          lane: LANES[lane],
          type: 'number',
          value: reads[LANES[lane]][slot]
        });
      }
    }
    return out;
  }

  // Where the symbols of one byte sit inside a lane. The unpacker reads each chunk
  // of sixteen bytes back to front, so the place is mirrored inside the chunk.
  function laneAt(payloadLength, offset) {
    const chunk = GTA.cipher.CHUNK;
    const start = Math.floor(offset / chunk) * chunk;
    const size = Math.min(chunk, payloadLength - start);
    return start + size - 1 - (offset - start);
  }

  // Window of values for the editor. Without a filter `from` is the first value
  // index of the page. With a filter the whole body is scanned and only the rows
  // holding that number are collected, skipping the first `from` of them.
  function values(payload, options) {
    const limit = options && options.limit !== undefined ? options.limit : 24;
    const from = options && options.from !== undefined ? options.from : 0;
    const filter = options && options.filter ? String(options.filter).trim() : '';
    const wanted = Number(filter);
    const rows = [];
    if (filter && Number.isFinite(wanted)) {
      let seen = 0;
      for (let offset = 0; offset < payload.length && rows.length < limit; offset++) {
        for (const row of rowsOf(payload, offset)) {
          if (row.value !== wanted) continue;
          if (seen++ >= from && rows.length < limit) rows.push(row);
        }
      }
      return rows;
    }
    const first = Math.max(0, Math.min(from, Math.max(0, total(payload) - limit)));
    for (let offset = Math.floor(first / VALUES_PER_BYTE);
      offset < payload.length && rows.length < limit; offset++) {
      for (const row of rowsOf(payload, offset)) {
        if (row.index >= first) rows.push(row);
      }
    }
    return rows.slice(0, limit);
  }

  // How many rows a numeric filter finds, so the editor can count pages.
  function matching(payload, wanted) {
    if (!Number.isFinite(wanted)) return total(payload);
    let hits = 0;
    for (let offset = 0; offset < payload.length; offset++) {
      for (const row of rowsOf(payload, offset)) {
        if (row.value === wanted) hits++;
      }
    }
    return hits;
  }

  // The editable unit of a story body is one read of one byte, which is what a row
  // shows. A read is carried by two three bit symbols of its lane, so a patch
  // writes that pair and the encoder picks the byte that reproduces it while
  // keeping the rest of the body as close to the original as it can.
  function applyPatches(payload, patches) {
    if (!patches.length) return payload;
    const lanes = GTA.cipher.decode(payload);
    const width = GTA.cipher.SYMBOLS_PER_BYTE * 2;
    const touched = new Set();
    for (const patch of patches) {
      if (patch.index < 0 || patch.index >= total(payload)) {
        throw Object.assign(new Error('Value ' + patch.index + ' is outside the story body.'),
          { code: 'GTA_PATCH_RANGE' });
      }
      const offset = Math.floor(patch.index / VALUES_PER_BYTE);
      const place = patch.index % VALUES_PER_BYTE;
      const slot = Math.floor(place / LANES.length);
      const laneIndex = place % LANES.length;
      const lane = laneIndex === 1 ? lanes.high : lanes.low;
      const block = laneAt(payload.length, offset);
      // Two symbols per read inside the lane.
      const first = block * GTA.cipher.SYMBOLS_PER_BYTE + slot * 2;
      lane[first] = patch.value & 7;
      lane[first + 1] = patch.value >> 3;
      const at = block * width
        + (laneIndex === 1 ? GTA.cipher.SYMBOLS_PER_BYTE : 0)
        + slot * 2;
      touched.add(at);
      touched.add(at + 1);
    }
    const packed = GTA.cipher.encode(lanes, payload.length, touched);
    if (packed.length !== payload.length) {
      throw Object.assign(
        new Error('The edited body is ' + packed.length + ' bytes but the block expects '
          + payload.length + '.'),
        { code: 'GTA_ASAV_LENGTH' }
      );
    }
    return packed;
  }

  GTA.storySlot = {
    inspect, values, total, matching, applyPatches, hashOf, rowsOf,
    ENCRYPTED_ENTROPY, VALUES_PER_BYTE, VALUE_MAX, LANES
  };
})(window.GTA);
