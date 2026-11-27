// The game's save signature ("Save Game Header", file `1` of a victory slot).
//
// Every container holds two blocks:
//   "Save Game Data"   the payload (ASAV)
//   "Save Game Header" a 296 byte structure that describes the payload
//
// The header carries two 32 bit hashes; the game recomputes both on load and
// refuses the save when either mismatches, so every edit must resign.

import { u32, setU32, hex, readUtf16 } from './bytes.js';
import { accumulateSigned, finish } from './joaat.js';

export const HEADER_SIZE = 296;
export const VERSION = 6;

// Offsets inside the 296 byte header.
export const FIELD = {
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

function hashRange(data, from, to, seed) {
  return finish(accumulateSigned(data, from, to, seed));
}

/** Hash of the whole "Save Game Data" block. */
export function dataHash(dataBlock) {
  return hashRange(dataBlock, 0, dataBlock.length, 0);
}

/**
 * Hash of the header itself. The game chains fixed ranges in order: the block
 * id, the name field, the three slot values and finally the data hash. The
 * version, size and the hash field itself are excluded.
 */
export function headerHash(header) {
  let h = hashRange(header, FIELD.id, FIELD.id + FIELD.idSize, 0);
  h = hashRange(header, FIELD.name, FIELD.name + FIELD.nameSize, h);
  h = hashRange(header, FIELD.slot, FIELD.slot + 4, h);
  h = hashRange(header, FIELD.previousSize, FIELD.previousSize + 4, h);
  h = hashRange(header, FIELD.capacity, FIELD.capacity + 4, h);
  h = hashRange(header, FIELD.dataHash, FIELD.dataHash + 4, h);
  return h;
}

/** Check a header against the data block it describes. */
export function verify(header, dataBlock) {
  if (!header || header.length !== HEADER_SIZE) {
    return { ok: false, reason: 'The header block is not 296 bytes.' };
  }
  const expectedData = dataHash(dataBlock);
  const expectedHeader = headerHash(header);
  const storedData = u32(header, FIELD.dataHash);
  const storedHeader = u32(header, FIELD.headerHash);
  return {
    ok: storedData === expectedData && storedHeader === expectedHeader,
    dataOk: storedData === expectedData,
    headerOk: storedHeader === expectedHeader,
    computedDataHash: expectedData,
    computedHeaderHash: expectedHeader,
    storedDataHash: storedData,
    storedHeaderHash: storedHeader,
    version: u32(header, FIELD.version),
    dataSize: u32(header, FIELD.dataSize)
  };
}

/** Return a copy of the header with both hashes recomputed for the data block. */
export function resign(header, dataBlock) {
  if (!header || header.length !== HEADER_SIZE) {
    throw new Error('The header block is not 296 bytes.');
  }
  const out = new Uint8Array(header);
  setU32(out, FIELD.dataHash, dataHash(dataBlock));
  setU32(out, FIELD.headerHash, headerHash(out));
  return out;
}

/** Read the header fields worth showing in the inspector. */
export function describe(header) {
  if (!header || header.length !== HEADER_SIZE) return null;
  return {
    version: u32(header, FIELD.version),
    dataSize: u32(header, FIELD.dataSize),
    dataHash: u32(header, FIELD.dataHash),
    headerHash: u32(header, FIELD.headerHash),
    id: hex(header.subarray(FIELD.id, FIELD.id + FIELD.idSize)),
    slot: u32(header, FIELD.slot),
    previousSize: u32(header, FIELD.previousSize),
    capacity: u32(header, FIELD.capacity),
    name: readUtf16(header, FIELD.name, FIELD.nameSize)
  };
}

/** Build a fresh 296 byte header signed over the given data block. */
export function buildHeader({ dataBlock, slot = 0, name = 'Save Game Data', previousSize = 0, capacity = 0, id = new Uint8Array(8) }) {
  const out = new Uint8Array(HEADER_SIZE);
  setU32(out, FIELD.version, VERSION);
  setU32(out, FIELD.dataSize, dataBlock.length);
  out.set(id.subarray(0, FIELD.idSize), FIELD.id);
  setU32(out, FIELD.slot, slot);
  setU32(out, FIELD.previousSize, previousSize);
  setU32(out, FIELD.capacity, capacity);
  for (let i = 0; i < name.length; i++) {
    out[FIELD.name + i * 2] = name.charCodeAt(i) & 0xff;
    out[FIELD.name + i * 2 + 1] = name.charCodeAt(i) >> 8;
  }
  setU32(out, FIELD.dataHash, dataHash(dataBlock));
  setU32(out, FIELD.headerHash, headerHash(out));
  return out;
}
