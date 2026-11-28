// The story body codec: protection → LZ4 → JSAV, plus the trailer signer.
// Built entirely from the static tables (core/tables.js).

import { makeBlockTransform, makeCounterStream } from './protection.js';
import { decodeBlock } from './lz4.js';
import { createTrailerGenerator } from './trailer/generator.js';
import { u32 } from './bytes.js';

const HEADER_SIZE = 0x170;

/**
 * Decode and re-encrypt the packed body of a story ASAV block.
 * Returns { crypt, decode } where decode maps the raw block bytes to
 * { plain, packed, padded, end, pad }.
 */
export function createBodyCodec(tables) {
  const block = makeBlockTransform(tables.body);
  // Every crypt call restarts the counter stream from the fixed initial
  // counter, so decrypt → re-encrypt returns the original ciphertext.
  const crypt = input => makeCounterStream(block, tables.body.counter)(input);
  return {
    crypt,
    decode(data) {
      if (!data || data.length < 0x190 || data[0] !== 0x41 || data[1] !== 0x53 ||
          data[2] !== 0x41 || data[3] !== 0x56 || u32(data, 4) !== 2 ||
          u32(data, 8) !== 1 || u32(data, 12) !== 3) {
        throw new Error('Unsupported ASAV story save.');
      }
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const end = Number(dv.getBigUint64(0x168, true));
      if (!Number.isSafeInteger(end) || end > data.length || end < 0x190 || (end - 0x190) % 16) {
        throw new Error('Invalid story framing.');
      }
      const padded = crypt(data.subarray(HEADER_SIZE, end - 32));
      const pad = padded[padded.length - 1];
      if (pad < 1 || pad > 16 || !padded.subarray(padded.length - pad).every(v => v === pad)) {
        throw new Error('Invalid body padding.');
      }
      const packed = padded.subarray(0, padded.length - pad);
      if (packed.length + HEADER_SIZE !== u32(data, 0x18)) throw new Error('Packed length mismatch.');
      const size = u32(data, 0x1c) - HEADER_SIZE;
      if (size < 16 || size > 64 * 1024 * 1024) throw new Error('Invalid decoded size.');
      const plain = decodeBlock(packed, size);
      if (plain.length !== size) throw new Error('Logical length mismatch.');
      return { plain, packed, padded, end, pad };
    }
  };
}

/** Full codec: body protection + LZ4 + integrity trailer signer. */
export function createCodec(tables) {
  return {
    body: createBodyCodec(tables),
    sign: createTrailerGenerator(tables)
  };
}
