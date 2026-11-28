// The LZ4 block format used by the story payload (the game packs the JSAV
// document with raw LZ4 blocks before the protection layer encrypts them).
//
// The decoder is a bounded, allocation-light reader of the public format.
// The encoder is a greedy single-pass compressor whose output decodes back to
// the input byte for byte. The game's own encoder is not bit-exact with any
// compressor, so the decoder never assumes one producer's choices: it accepts
// any valid block.

import { view } from './bytes.js';

const MAX_INPUT = 64 * 1024 * 1024;

/** Decode one raw LZ4 block. `limit` is the exact expected output length. */
export function decodeBlock(input, limit) {
  const data = view(input);
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > MAX_INPUT) {
    throw new RangeError(`Expected an output limit between 0 and ${MAX_INPUT} bytes.`);
  }
  const out = new Uint8Array(limit);
  let ip = 0, op = 0;
  const byte = () => {
    if (ip >= data.length) throw new Error('Truncated LZ4 block.');
    return data[ip++];
  };
  // Extended lengths: a 15 nibble means more bytes follow, 255 keeps going.
  function length(n) {
    if (n === 15) {
      let extra;
      do {
        extra = byte();
        n += extra;
        if (n > limit) throw new Error('LZ4 output limit exceeded.');
      } while (extra === 255);
    }
    return n;
  }
  if (data.length === 0) throw new Error('Missing LZ4 token.');
  while (ip < data.length) {
    const token = byte();
    const literals = length(token >>> 4);
    if (literals > data.length - ip) throw new Error('Truncated LZ4 literals.');
    if (literals > limit - op) throw new Error('LZ4 output limit exceeded.');
    out.set(data.subarray(ip, ip + literals), op);
    ip += literals;
    op += literals;
    if (ip === data.length) return out.subarray(0, op); // final literals only
    const offset = byte() | (byte() << 8);
    if (offset === 0 || offset > op) throw new Error('Invalid LZ4 match offset.');
    const match = length(token & 15) + 4;
    if (match > limit - op) throw new Error('LZ4 output limit exceeded.');
    for (let i = 0; i < match; i++) out[op] = out[op - offset], op++;
  }
  throw new Error('Missing final LZ4 literal sequence.');
}

/**
 * Encode one raw LZ4 block. The encoder leaves the final five bytes literal
 * and starts the last match at least twelve bytes before the end, which is
 * what the reference decoder assumes; every produced block decodes to the
 * input exactly.
 */
export function encodeBlock(input) {
  const data = view(input);
  if (data.length > MAX_INPUT) throw new RangeError(`Expected at most ${MAX_INPUT} bytes.`);
  const out = new Uint8Array(data.length + Math.ceil(data.length / 255) + 32);
  const table = new Int32Array(65536).fill(-1);
  let op = 0, p = 0, anchor = 0;
  const hash = pos => (Math.imul(data[pos] | (data[pos + 1] << 8) | (data[pos + 2] << 16) | (data[pos + 3] << 24), 0x9e3779b1) >>> 16);
  const extended = n => { while (n >= 255) { out[op++] = 255; n -= 255; } out[op++] = n; };
  // One LZ4 sequence: token, extended literal length, literals, offset, match length.
  function sequence(end, match, length) {
    const literals = end - anchor;
    const ml = length ? length - 4 : 0;
    out[op++] = (Math.min(literals, 15) << 4) | Math.min(ml, 15);
    if (literals >= 15) extended(literals - 15);
    out.set(data.subarray(anchor, end), op);
    op += literals;
    if (length) {
      out[op++] = (end - match) & 0xff;
      out[op++] = ((end - match) >> 8) & 0xff;
      if (ml >= 15) extended(ml - 15);
    }
  }
  while (p <= data.length - 12) {
    const h = hash(p);
    const match = table[h];
    table[h] = p;
    if (match >= 0 && p - match <= 65535 &&
        data[match] === data[p] && data[match + 1] === data[p + 1] &&
        data[match + 2] === data[p + 2] && data[match + 3] === data[p + 3]) {
      let length = 4;
      while (p + length < data.length - 5 && data[match + length] === data[p + length]) length++;
      sequence(p, match, length);
      const start = p;
      p += length;
      anchor = p;
      for (let j = start + 1; j < p && j <= data.length - 12; j++) table[hash(j)] = j;
    } else {
      p++;
    }
  }
  sequence(data.length, 0, 0);
  return out.subarray(0, op);
}
