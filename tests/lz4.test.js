// LZ4 block format tests.
import { describe, expect, it } from 'vitest';
import { decodeBlock, encodeBlock } from '../src/core/lz4.js';

function pseudoRandom(length, seed = 12345) {
  const out = new Uint8Array(length);
  let s = seed;
  for (let i = 0; i < length; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    out[i] = (s >>> 16) & 0xff;
  }
  return out;
}

describe('lz4', () => {
  it('round-trips incompressible data', () => {
    const data = pseudoRandom(10000);
    const packed = encodeBlock(data);
    expect(decodeBlock(packed, data.length)).toEqual(data);
  });

  it('round-trips highly compressible data', () => {
    const data = new Uint8Array(70000).fill(0x2a);
    const packed = encodeBlock(data);
    expect(packed.length).toBeLessThan(2000);
    expect(decodeBlock(packed, data.length)).toEqual(data);
  });

  it('round-trips mixed content including long matches', () => {
    const data = pseudoRandom(5000, 7);
    data.set(data.subarray(0, 1000), 4000); // repeated run near the end
    data.set(new Uint8Array(200).fill(9), 2000);
    const packed = encodeBlock(data);
    expect(decodeBlock(packed, data.length)).toEqual(data);
  });

  it('handles the empty input', () => {
    const packed = encodeBlock(new Uint8Array(0));
    expect(decodeBlock(packed, 0)).toEqual(new Uint8Array(0));
  });

  it('decodes to the actual size, not the declared limit', () => {
    const data = pseudoRandom(100);
    const packed = encodeBlock(data);
    // The decoder stops at the final literal run; the caller checks the
    // logical length (see story-codec.js).
    expect(decodeBlock(packed, data.length + 1).length).toBe(data.length);
  });

  it('rejects truncated input', () => {
    const data = pseudoRandom(200);
    const packed = encodeBlock(data);
    expect(() => decodeBlock(packed.subarray(0, packed.length - 5), data.length)).toThrow();
  });
});
