// Word encoder: the inverse of makeWordDecoder. Each 32-bit value becomes 18
// encoded symbols through two independently-derived share paths whose outputs
// are combined by the op table (RVAs 0x560d580 and 0x5612d30).
//
// The per-byte symbol rows come from two 768-byte tables in the image; the
// `byteAt` callback reads them. All op tokens below are opaque selectors.

const TOKENS = {
  low: {
    first: 0x60000059f7n,    // op for the first byte of the low share
    rest: 0x6000005274n,     // op for the remaining three bytes
    table: 0x5fbde10,
    shifted: 0x40012000004770n
  },
  high: {
    first: 0x6000002182n,
    rest: 0x6000001602n,
    table: 0x5fbe110,
    shifted: 0x40012000001eb0n
  },
  combine: 0x22000002590n,
  normalize: 0xc01f000c0684cn
};

export function makeWordEncoder(ops, byteAt) {
  return function encodeWord(value, slotToken) {
    if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
      throw new RangeError('Expected a uint32 word.');
    }
    // For each share path: per byte of the word, look up a 3-byte row that
    // unpacks into six 3-bit symbols (low/high pairs); four rows join into a
    // 24-symbol stream that the shifted op folds into 18 encoded bytes.
    const shares = [];
    for (const side of [TOKENS.low, TOKENS.high]) {
      const raw = new Uint8Array(24);
      const pieces = new Uint8Array(32);
      const joined = new Uint8Array(24);
      const out = new Uint8Array(40);
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 3; j++) {
          const b = byteAt(side.table + ((value >>> (8 * i)) & 255) * 3 + j);
          raw[6 * i + 2 * j] = b & 7;
          raw[6 * i + 2 * j + 1] = b >>> 3;
        }
      }
      for (let i = 0; i < 4; i++) {
        ops.binary(i === 0 ? side.first : side.rest, raw.subarray(6 * i), raw.subarray(6 * i),
          pieces.subarray(i === 0 ? 0 : 8 + 6 * (i - 1)));
      }
      // The first piece contributes 6 bytes, the rest 4 bytes each, leaving
      // narrow gaps the shifted op knows how to bridge.
      joined.set(pieces.subarray(0, 6), 0);
      for (let i = 1; i < 4; i++) {
        joined.set(pieces.subarray(10 + 6 * (i - 1), 14 + 6 * (i - 1)), 6 + 4 * (i - 1));
      }
      ops.shifted(side.shifted, joined, joined, out);
      shares.push(out);
    }
    const sum = new Uint8Array(40);
    const normalized = new Uint8Array(40);
    const encoded = new Uint8Array(18);
    ops.binary(TOKENS.combine, shares[0], shares[1], sum);
    ops.unaryWord(TOKENS.normalize, sum, normalized);
    ops.binary(slotToken, normalized, normalized, encoded);
    return encoded;
  };
}
