// The trailer lookup machinery: three table-driven carry chains plus the
// packed 3-bit symbol format the tables are stored in.
//
// Every op consumes input bytes through a lookup table keyed by
// (mapped offset byte, input byte, carry), producing one output byte per
// step while carrying the top bits into the next lookup. A token selects the
// op's table offset and how many outputs come from each phase:
//
//   binary     offset | prefix | count | tail  both inputs drive the lookup;
//                                         the tail phase drops the first input
//   shifted    the first `prefix` inputs only carry (no output), then `count`
//                                         outputs, then `tail` carry-only
//   unaryWord  a word (16-bit) table variant; the tail phase reuses input
//                                         from index 2
//
// Tokens are opaque u64 selectors extracted from the game; this file contains
// only the shape of the algorithms.

export const BLOCK_SIZE = 16;

/** Split an op token into its table offset and phase lengths. */
export function tokenFields(token) {
  if (typeof token !== 'bigint' || token < 0n || token > 0xffffffffffffffffn) {
    throw new TypeError('Expected a uint64 op token.');
  }
  return {
    offset: Number(token & 0x3fffffn),
    prefix: Number((token >> 22n) & 0x3fffn),
    count: Number((token >> 36n) & 0x3fffn),
    tail: Number(token >> 50n)
  };
}

/** Read `count` 3-bit symbols from a packed byte range. */
export function unpack3(input, count) {
  if (!Number.isInteger(count) || count < 0 || count > 1000000 ||
      Math.ceil(count * 3 / 8) > input.length) {
    throw new RangeError('Invalid packed symbol range.');
  }
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) {
    const bit = i * 3;
    const at = bit >>> 3;
    const shift = bit & 7;
    out[i] = ((input[at] | ((input[at + 1] || 0) << 8)) >>> shift) & 7;
  }
  return out;
}

/** Build the three op families over table accessor callbacks. */
export function makeEncodedOps({ mapByte, lookupByte, lookupWord }) {
  for (const f of [mapByte, lookupByte, lookupWord]) {
    if (typeof f !== 'function') throw new TypeError('Expected table accessor callbacks.');
  }
  const get = (b, i) => {
    if (i < 0 || i >= b.length) throw new RangeError('Encoded input out of bounds.');
    return b[i];
  };
  const put = (b, i, v) => {
    if (i < 0 || i >= b.length) throw new RangeError('Encoded output out of bounds.');
    b[i] = v & 7;
  };
  const mapped = (offset, i) => {
    const v = mapByte(offset + i);
    if (!Number.isInteger(v) || v < 0 || v > 255) throw new RangeError('Invalid mapping byte.');
    return v;
  };
  const byte = i => {
    const v = lookupByte(i);
    if (!Number.isInteger(v) || v < 0 || v > 255) throw new RangeError('Invalid byte lookup.');
    return v;
  };
  const word = i => {
    const v = lookupWord(i);
    if (!Number.isInteger(v) || v < 0 || v > 65535) throw new RangeError('Invalid word lookup.');
    return v;
  };

  // Both inputs drive the lookup; the tail phase keeps carrying on the
  // second input alone.
  function binary(token, a, b, out) {
    const f = tokenFields(token);
    let carry = 0;
    for (let i = 0; i < f.count; i++) {
      carry = byte((((mapped(f.offset, i) << 3) ^ get(b, i)) << 8) ^ get(a, i) ^ (carry & 0xf8));
      put(out, i, carry);
    }
    for (let i = 0; i < f.tail; i++) {
      carry = byte((((mapped(f.offset, f.count + i) << 3) ^ get(b, f.count + i)) << 8) ^ (carry & 0xf8));
      put(out, f.count + i, carry);
    }
  }

  // The first `prefix` inputs carry without emitting; then `count` outputs,
  // then `tail` carry-only steps over the mapping table alone.
  function shifted(token, a, b, out) {
    const f = tokenFields(token);
    let carry = 0;
    for (let i = 0; i < f.prefix; i++) {
      carry = byte((((mapped(f.offset, i) << 3) ^ get(b, i)) << 8) ^ get(a, i) ^ (carry & 0xf8));
    }
    for (let i = 0; i < f.count; i++) {
      const j = f.prefix + i;
      carry = byte((((mapped(f.offset, j) << 3) ^ get(b, j)) << 8) ^ get(a, j) ^ (carry & 0xf8));
      put(out, i, carry);
    }
    for (let i = 0; i < f.tail; i++) {
      carry = byte((mapped(f.offset, f.prefix + f.count + i) << 11) ^ (carry & 0xf8));
      put(out, f.count + i, carry);
    }
  }

  // Word-table variant. The tail phase reuses the input starting at index 2.
  function unaryWord(token, a, out) {
    const f = tokenFields(token);
    let carry = 0;
    for (let i = 0; i < f.prefix; i++) {
      carry = word((mapped(f.offset, i) << 12) ^ get(a, i) ^ (carry & 0xff8));
    }
    for (let i = 0; i < f.count; i++) {
      const j = f.prefix + i;
      carry = word((mapped(f.offset, j) << 12) ^ get(a, j) ^ (carry & 0xff8));
      put(out, i, carry);
    }
    for (let i = 0; i < f.tail; i++) {
      carry = word((mapped(f.offset, f.prefix + f.count + i) << 12) ^ get(a, 2 + i) ^ carry);
      put(out, f.count + i, carry);
    }
  }

  return { binary, shifted, unaryWord };
}

/** Decode the 277-byte setup blob into the 0x218-byte state layout. */
export function parseSetupPayload(input) {
  if (input.length !== 277) throw new RangeError('Expected a 277-byte setup payload.');
  const state = new Uint8Array(0x218);
  let at = 0;
  const take = n => input.subarray(at, (at += n));
  state.set(take(8), 0);
  for (let i = 0; i < 4; i++) state.set(unpack3(take(25), 66), 8 + i * 66);
  state.set(take(8), 0x110);
  for (let i = 0; i < 8; i++) state.set(unpack3(take(7), 18), 0x118 + i * 18);
  state[0x1a8] = input[at++] === 1 ? 1 : 0;
  state.set(take(64), 0x1a9);
  state.set(take(8), 0x1f0);
  state.set(take(32), 0x1f8);
  if (at !== 277) throw new Error('Setup layout mismatch.');
  return state;
}

/** Reconstruct a 32-bit value from 18 encoded symbols (RVA 0x560d410). */
export function makeWordDecoder(ops, nibbleByte) {
  return function decodeWord(input) {
    if (input.length < 18) throw new RangeError('Expected 18 encoded symbols.');
    const first = new Uint8Array(32);
    const work = new Uint8Array(32);
    const a = new Uint8Array(4);
    const b = new Uint8Array(4);
    ops.binary(0x12000004624n, input, input, first);
    ops.unaryWord(0xc00f000c047aan, first, work);
    let out = 0;
    for (let i = 0; i < 8; i++) {
      ops.binary(0x4000003b48n, work, work, a);
      if (i < 7) ops.shifted(0x80100008066bbn, work, work, work);
      ops.binary(0x40000060e8n, a, a, b);
      const n = nibbleByte((b[3] << 3) ^ b[2]);
      if (!Number.isInteger(n) || n < 0 || n > 255) throw new RangeError('Invalid nibble lookup.');
      const digit = i & 1 ? n >>> 4 : n & 15;
      out = (out | (digit << (i * 4))) >>> 0;
    }
    return out;
  };
}
