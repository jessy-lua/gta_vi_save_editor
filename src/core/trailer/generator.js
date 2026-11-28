// The story integrity trailer: a 32-byte digest appended to every sealed
// story slot. Computing it continues a SHA-256 over the covered bytes, then
// feeds the state through the static trailer tables and the arithmetic
// model. Everything the pipeline needs ships in core/data/codec-tables.bin —
// the game executable is never touched at runtime.

import { continueHash } from './sha256.js';
import { ENCODE } from './state.js';
import { makeModel } from './model.js';
import { makeWordEncoder } from './word-codec.js';

const NIBBLE_WINDOW_RVA = 0x5fbddd0;
const NIBBLE_TABLE_RVA = 0x5fbf020;

function readU64(bytes, at) {
  let v = 0n;
  for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(bytes[at + i]);
  return v;
}

/**
 * Build the trailer signer. `tables` is the context from core/tables.js.
 * The returned function maps covered bytes → 32-byte digest.
 */
export function createTrailerGenerator(tables) {
  const { ops, state, suffix, setup, nibbleWindow, nibbleWindowRva, nibbleTable, readStatic } = tables;
  if (readU64(setup, 0) !== 64n || readU64(setup, 0x110) !== 0n || readU64(setup, 0x1f0) !== 0n) {
    throw new Error('Unexpected trailer setup constants.');
  }
  // The word encoder reads its symbol rows from the nibble window by RVA.
  const wordEncoder = makeWordEncoder(ops, rva => nibbleWindow[rva - NIBBLE_WINDOW_RVA]);

  function outer(inner) {
    const model = makeModel(tables, tables.program, readStatic);
    // Encode the eight state words into a 144-byte block of 18-byte rows.
    const words = new Uint8Array(144);
    for (let i = 0; i < 8; i++) {
      const word = ((inner[i * 4] << 24) | (inner[i * 4 + 1] << 16) |
                    (inner[i * 4 + 2] << 8) | inner[i * 4 + 3]) >>> 0;
      words.set(wordEncoder(word, ENCODE[i]), i * 18);
    }
    const wordsAt = model.alloc(words);
    const packedAt = model.alloc(512);
    model.call(0x5613250, [wordsAt, 32n, packedAt]);
    const packed = model.read(packedAt, 130);
    const innerEncoded = new Uint8Array(130);
    const work = new Uint8Array(386);
    const input = new Uint8Array(386);
    ops.binary(0x82000004636n, packed, packed, innerEncoded);
    work.set(suffix, 128);
    work.fill(0, 0, 128);
    work[127] = 3;
    ops.binary(0x40008200000408en, innerEncoded, work, input);
    const inputAt = model.alloc(input);
    const outAt = model.alloc(256);
    model.call(0x560f320, [inputAt, 0x145fbee90n, outAt]);
    const encoded = model.read(outAt, 130);
    const normalized = new Uint8Array(130);
    ops.unaryWord(0xc07f000c044c5n, encoded, normalized);
    // 64 nibble steps assemble the 32-byte digest, low nibble first.
    const a = new Uint8Array(4);
    const b = new Uint8Array(4);
    const out = new Uint8Array(32);
    for (let i = 0; i < 64; i++) {
      ops.binary(0x4000001d73n, normalized, normalized, a);
      if (i < 63) ops.shifted(0x8080000804d9cn, normalized, normalized, normalized);
      ops.binary(0x4000001eacn, a, a, b);
      const index = (b[3] << 3) ^ b[2];
      if (index < 0 || index >= nibbleTable.length) {
        throw new Error('Digest digit lookup outside the static table.');
      }
      const v = nibbleTable[index];
      const digit = i & 1 ? v >>> 4 : v & 15;
      out[i >>> 1] ^= digit << ((i & 1) * 4);
    }
    out.reverse();
    return out;
  }

  return function generate(covered) {
    if (covered.length > 64 * 1024 * 1024) {
      throw new RangeError('Expected a bounded covered byte buffer.');
    }
    return outer(continueHash(covered, state, 64n));
  };
}
