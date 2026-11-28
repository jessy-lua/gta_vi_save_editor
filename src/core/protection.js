// The story payload protection: a 16-byte block transform driven by three
// families of tables extracted from the title image, applied in counter mode.
//
// The transform is parameterised — this file contains no game data, only the
// algorithm the game's tables drive (see core/image.js for extraction):
//   inputMaps   16 × 256 bytes   byte → byte substitution, one per state byte
//   mixTables   16 × 256 words   byte → word mixing, one per round/lane
//   roundWords  ≥ 56 words       per-round key material
//   outputMaps  16 × 256 bytes   state byte → output byte substitution
//
// Counter mode: keystream blocks are the transform of a 16-byte counter that
// increments over its last `width` bytes, XORed with the payload.

import { view } from './bytes.js';

export const BLOCK_SIZE = 16;

/** Build the block transform from extracted table sets. */
export function makeBlockTransform({ inputMaps, mixTables, roundWords, outputMaps }) {
  const checkTables = (tables, name, Type) => {
    if (!Array.isArray(tables) || tables.length !== 16 ||
        tables.some(t => !(t instanceof Type) || t.length !== 256)) {
      throw new TypeError(`Expected sixteen 256-entry ${Type.name} tables for ${name}.`);
    }
  };
  checkTables(inputMaps, 'inputMaps', Uint8Array);
  checkTables(mixTables, 'mixTables', Uint32Array);
  checkTables(outputMaps, 'outputMaps', Uint8Array);
  if (!(roundWords instanceof Uint32Array) || roundWords.length < 56) {
    throw new TypeError('Expected at least 56 round words.');
  }
  // Copy the parameters so caller mutation cannot alter an active model.
  inputMaps = inputMaps.map(t => t.slice());
  mixTables = mixTables.map(t => t.slice());
  outputMaps = outputMaps.map(t => t.slice());
  roundWords = roundWords.slice();

  const pick = (word, row) => (word >>> (24 - row * 8)) & 255;
  return function transform(block) {
    const data = view(block);
    if (data.length !== BLOCK_SIZE) throw new TypeError('Expected a 16-byte block.');
    let state = new Uint32Array(4);
    for (let col = 0; col < 4; col++) {
      let word = 0;
      for (let row = 0; row < 4; row++) {
        const i = col * 4 + row;
        word = ((word << 8) | inputMaps[i][data[i]]) >>> 0;
      }
      state[col] = (word ^ roundWords[col]) >>> 0;
    }
    for (let round = 1; round <= 13; round++) {
      const next = new Uint32Array(4);
      for (let col = 0; col < 4; col++) {
        let word = roundWords[round * 4 + col];
        for (let row = 0; row < 4; row++) {
          const src = (col + row) & 3;
          word = (word ^ mixTables[src * 4 + row][pick(state[src], row)]) >>> 0;
        }
        next[col] = word >>> 0;
      }
      state = next;
    }
    const out = new Uint8Array(BLOCK_SIZE);
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 4; row++) {
        const i = col * 4 + row;
        out[i] = outputMaps[i][pick(state[(col + row) & 3], row)];
      }
    }
    return out;
  };
}

/**
 * Counter-mode keystream over the transform. Returns an update(input) closure
 * usable as a streaming cipher; the counter carries across calls.
 */
export function makeCounterStream(transform, initialCounter, width = 16) {
  if (typeof transform !== 'function') throw new TypeError('Expected a transform function.');
  const counter = view(initialCounter);
  if (counter.length !== BLOCK_SIZE) throw new TypeError('Expected a 16-byte counter.');
  if (!Number.isInteger(width) || width < 1 || width > 16) {
    throw new RangeError('Counter width must be between 1 and 16.');
  }
  const state = new Uint8Array(counter);
  let stream = new Uint8Array(0), used = 0;
  return function update(input) {
    const data = view(input);
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      if (used === stream.length) {
        stream = transform(state);
        used = 0;
        for (let j = 15; j >= 16 - width; j--) {
          state[j] = (state[j] + 1) & 255;
          if (state[j] !== 0) break;
        }
      }
      out[i] = data[i] ^ stream[used++];
    }
    return out;
  };
}
