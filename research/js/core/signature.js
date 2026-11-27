// SPDX-License-Identifier: Apache-2.0
// The game's save signature.
//
// Every Xbox connected storage container of this game holds two blocks:
//   "Save Game Data"   the payload
//   "Save Game Header" a 296 byte structure that describes the payload
//
// The header carries two 32 bit hashes. The game recomputes both when it
// loads a save and refuses the save when either one does not match, so any
// edit has to update the header as well.
//
// The hash is the Jenkins one-at-a-time hash with the usual avalanche
// finisher. It differs from the textbook version in one place: the game
// reads the input as a *signed* char, so bytes above 0x7f subtract from the
// running value instead of adding to it. The same function is used for the
// field names of the settings profile, which is why the field name hashes in
// this project are case sensitive.
(function (GTA) {
  'use strict';

  const HEADER_SIZE = 296;
  const VERSION = 6;

  // Offsets inside the 296 byte header.
  const FIELD = {
    version: 0,
    dataSize: 4,
    dataHash: 8,
    headerHash: 12,
    id: 16,
    idSize: 8,
    slot: 24,
    previousSize: 28,
    capacity: 32,
    name: 36,
    nameSize: 256
  };

  /**
   * Jenkins one-at-a-time over a byte range, signed input, no finisher.
   */
  function joaatSigned(data, from, to, seed) {
    let h = seed >>> 0;
    for (let i = from; i < to; i++) {
      const value = data[i] << 24 >> 24; // signed char
      let t = (h + value) >>> 0;
      t = Math.imul(t, 1025) >>> 0; // h + (h << 10)
      h = (t ^ (t >>> 6)) >>> 0;
    }
    return h >>> 0;
  }

  /**
   * The avalanche step the game applies to every hash it stores.
   */
  function finish(h) {
    h = (h + (h << 3)) >>> 0;
    h = (h ^ (h >>> 11)) >>> 0;
    h = (h + (h << 15)) >>> 0;
    return h >>> 0;
  }

  function hashRange(data, from, to, seed) {
    return finish(joaatSigned(data, from, to, seed));
  }

  /**
   * Hash of the whole "Save Game Data" block.
   */
  function dataHash(dataBlock) {
    return hashRange(dataBlock, 0, dataBlock.length, 0);
  }

  /**
   * Hash of the header itself. The game chains the ranges in a fixed order:
   * the block id, the name field, the three slot values and finally the data
   * hash. The version, the size and the hash field itself are left out.
   */
  function headerHash(header) {
    let h = hashRange(header, FIELD.id, FIELD.id + FIELD.idSize, 0);
    h = hashRange(header, FIELD.name, FIELD.name + FIELD.nameSize, h);
    h = hashRange(header, FIELD.slot, FIELD.slot + 4, h);
    h = hashRange(header, FIELD.previousSize, FIELD.previousSize + 4, h);
    h = hashRange(header, FIELD.capacity, FIELD.capacity + 4, h);
    h = hashRange(header, FIELD.dataHash, FIELD.dataHash + 4, h);
    return h;
  }

  /**
   * Check a header against the data block it describes.
   */
  function verify(header, dataBlock) {
    if (!header || header.length !== HEADER_SIZE) {
      return { ok: false, reason: 'The header block is not 296 bytes.', dataHash: null, headerHash: null };
    }
    const expectedData = dataHash(dataBlock);
    const expectedHeader = headerHash(header);
    const storedData = GTA.bytes.u32(header, FIELD.dataHash);
    const storedHeader = GTA.bytes.u32(header, FIELD.headerHash);
    return {
      ok: storedData === expectedData && storedHeader === expectedHeader,
      dataOk: storedData === expectedData,
      headerOk: storedHeader === expectedHeader,
      dataHash: expectedData,
      headerHash: expectedHeader,
      storedDataHash: storedData,
      storedHeaderHash: storedHeader,
      version: GTA.bytes.u32(header, FIELD.version),
      dataSize: GTA.bytes.u32(header, FIELD.dataSize)
    };
  }

  /**
   * Return a copy of the header with both hashes recomputed for the data
   * block. The length never changes.
   */
  function resign(header, dataBlock) {
    if (!header || header.length !== HEADER_SIZE) {
      throw new Error('The header block is not 296 bytes.');
    }
    const out = new Uint8Array(header);
    GTA.bytes.setU32(out, FIELD.dataHash, dataHash(dataBlock));
    GTA.bytes.setU32(out, FIELD.headerHash, headerHash(out));
    return out;
  }

  /**
   * Read the header fields that are worth showing.
   */
  function describe(header) {
    if (!header || header.length !== HEADER_SIZE) return null;
    const nameBytes = header.subarray(FIELD.name, FIELD.name + FIELD.nameSize);
    let name = '';
    for (let i = 0; i + 1 < nameBytes.length; i += 2) {
      const code = nameBytes[i] | (nameBytes[i + 1] << 8);
      if (!code) break;
      name += String.fromCharCode(code);
    }
    return {
      version: GTA.bytes.u32(header, FIELD.version),
      dataSize: GTA.bytes.u32(header, FIELD.dataSize),
      dataHash: GTA.bytes.u32(header, FIELD.dataHash),
      headerHash: GTA.bytes.u32(header, FIELD.headerHash),
      id: GTA.bytes.hex(header.subarray(FIELD.id, FIELD.id + FIELD.idSize)),
      slot: GTA.bytes.u32(header, FIELD.slot),
      previousSize: GTA.bytes.u32(header, FIELD.previousSize),
      capacity: GTA.bytes.u32(header, FIELD.capacity),
      name
    };
  }

  GTA.signature = {
    HEADER_SIZE,
    VERSION,
    FIELD,
    joaatSigned,
    finish,
    hashRange,
    dataHash,
    headerHash,
    verify,
    resign,
    describe
  };
})(window.GTA);
