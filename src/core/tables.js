// The static codec tables: everything the story codec needs, shipped with
// the app so no game executable is required at runtime.
//
// The container (src/core/data/codec-tables.bin) is generated once by
// tools/build-tables.mjs from the supported title image. This module parses
// it and assembles the runtime objects: the body protection tables, the
// trailer op families, the decoded setup state and the static memory reader
// the arithmetic model uses for its few fixed references.

import { makeBlockTransform } from './protection.js';
import { makeEncodedOps, makeWordDecoder, parseSetupPayload, unpack3 } from './trailer/encoded-ops.js';
import { decodeState } from './trailer/state.js';
import { loadProgram } from './trailer/model.js';
import programJson from './data/trailer-program.json' with { type: 'json' };

const MAGIC = 0x42545643; // 'CVTB'

// Section ids of the container format (see tools/build-tables.mjs).
const SECTION = {
  ROUND_WORDS: 1, INPUT_MAPS: 2, MIX_TABLES: 3, OUTPUT_MAPS: 4, COUNTER: 5,
  BYTE_TABLE: 6, WORD_TABLE: 7, MAP_BYTES: 8, NIBBLE_BYTES: 9,
  NIBBLE_TABLE: 10, SETUP_TAIL: 11, STATIC_SPANS: 12
};

/**
 * Parse the static blob into raw sections. Throws when the blob is missing,
 * truncated or from an unsupported format version.
 */
export function parseTablesBlob(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (data.length < 8 || dv.getUint32(0, true) !== MAGIC) {
    throw new Error('Missing or corrupted codec tables (bad magic).');
  }
  const version = dv.getUint16(4, true);
  if (version !== 1) throw new Error(`Unsupported codec tables format v${version}.`);
  const count = dv.getUint16(6, true);
  const sections = new Map();
  let at = 8;
  for (let i = 0; i < count; i++) {
    if (at + 8 > data.length) throw new Error('Truncated codec tables header.');
    const id = dv.getUint16(at, true);
    const length = dv.getUint32(at + 4, true);
    at += 8;
    if (at + length > data.length) throw new Error('Truncated codec tables section.');
    sections.set(id, data.subarray(at, at + length));
    at += length;
  }
  if (at !== data.length) throw new Error('Trailing bytes in codec tables.');
  return sections;
}

function wordsLe(bytes, count) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Uint32Array.from({ length: count }, (_, i) => dv.getUint32(i * 4, true));
}

/**
 * Build the runtime codec context from the static blob:
 *   body        the protection tables (see core/protection.js)
 *   ops         the three trailer op families
 *   decodeWord  18 symbols → 32-bit word
 *   state       the eight decoded setup words (the continued hash IV)
 *   suffix      the packed suffix symbols copied into the pipeline input
 *   setup       the raw setup state layout
 *   nibbleTable digest digit table
 *   readStatic(rva, size)  fixed image spans the model reads
 */
export function createTables(data) {
  const s = parseTablesBlob(data);
  const get = id => {
    const v = s.get(id);
    if (!v) throw new Error('Codec tables section missing: ' + id);
    return v;
  };

  const body = {
    inputMaps: Array.from({ length: 16 }, (_, i) => get(SECTION.INPUT_MAPS).subarray(i * 256, (i + 1) * 256)),
    mixTables: Array.from({ length: 16 }, (_, i) => wordsLe(get(SECTION.MIX_TABLES).subarray(i * 1024, (i + 1) * 1024), 256)),
    outputMaps: Array.from({ length: 16 }, (_, i) => get(SECTION.OUTPUT_MAPS).subarray(i * 256, (i + 1) * 256)),
    roundWords: wordsLe(get(SECTION.ROUND_WORDS), 60),
    counter: get(SECTION.COUNTER)
  };

  const byteTable = get(SECTION.BYTE_TABLE);
  const wordTable = get(SECTION.WORD_TABLE);
  const mapBytes = get(SECTION.MAP_BYTES);
  const nibbleBytes = get(SECTION.NIBBLE_BYTES);
  const nibbleTable = get(SECTION.NIBBLE_TABLE);
  const setupTail = get(SECTION.SETUP_TAIL);

  const bounded = (i, n, what) => {
    if (!Number.isSafeInteger(i) || i < 0 || i >= n) {
      throw new RangeError(`Lookup outside the static ${what} table.`);
    }
    return i;
  };
  const ops = makeEncodedOps({
    mapByte: i => mapBytes[bounded(i, mapBytes.length, 'mapping')],
    lookupByte: i => byteTable[bounded(i, byteTable.length, 'byte')],
    lookupWord: i => {
      const at = bounded(i, wordTable.length / 2, 'word') * 2;
      return wordTable[at] | (wordTable[at + 1] << 8);
    }
  });
  const decodeWord = makeWordDecoder(ops, i => nibbleBytes[bounded(i, nibbleBytes.length, 'nibble')]);

  const setup = parseSetupPayload(setupTail.subarray(0, 277));
  const suffix = unpack3(setupTail.subarray(277), 258);
  const state = decodeState({ ops, decodeWord }, setup);

  // The model's fixed static references, extracted as spans by the build tool.
  const spans = [];
  {
    const blob = get(SECTION.STATIC_SPANS);
    const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    const count = dv.getUint32(0, true);
    let at = 4;
    for (let i = 0; i < count; i++) {
      const rva = dv.getUint32(at, true);
      const length = dv.getUint32(at + 4, true);
      at += 8;
      spans.push({ rva, bytes: blob.subarray(at, at + length) });
      at += length;
    }
  }
  function readStatic(rva, size = 1) {
    const span = spans.find(x => rva >= x.rva && rva + size <= x.rva + x.bytes.length);
    if (!span) throw new Error(`Static reference outside the extracted spans: 0x${rva.toString(16)}.`);
    return span.bytes.subarray(rva - span.rva, rva - span.rva + size);
  }

  return {
    body,
    ops,
    decodeWord,
    setup,
    suffix,
    state,
    // Window [0x5fbddd0, 0x5fbf020): the digest nibble lookup and the word
    // encoder's two symbol-row tables (0x5fbde10 / 0x5fbe110).
    nibbleWindow: nibbleBytes,
    nibbleWindowRva: 0x5fbddd0,
    nibbleTable,
    readStatic,
    program: loadProgram(programJson)
  };
}

/** The static program listing, as model rows (also used standalone). */
export function programRows() {
  return loadProgram(programJson);
}
