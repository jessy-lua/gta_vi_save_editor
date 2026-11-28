// Byte helper and SHA-256 sanity tests.
import { describe, expect, it } from 'vitest';
import {
  utf8, text, hex, unhex, concat, equal, u32, setU32, sha256, sha256Hex
} from '../src/core/bytes.js';

describe('bytes', () => {
  it('round-trips utf-8', () => {
    expect(text(utf8('héllo → ✓'))).toBe('héllo → ✓');
  });

  it('hex encodes and decodes', () => {
    expect(hex(unhex('0x0aFf'))).toBe('0aff');
    expect(equal(unhex('deadbeef'), unhex('de ad be ef'))).toBe(true);
  });

  it('concatenates views', () => {
    const out = concat([utf8('ab'), unhex('ff'), new Uint8Array(0)]);
    expect(out.length).toBe(3);
    expect(hex(out)).toBe('6162ff');
  });

  it('u32/setU32 wrap unsigned correctly', () => {
    const b = new Uint8Array(8);
    setU32(b, 0, 0xd3f59a5e);
    expect(u32(b, 0)).toBe(0xd3f59a5e);
    expect(hex(b)).toBe('5e9af5d300000000');
  });
});

describe('sha256', () => {
  it('matches the FIPS 180-4 vectors', () => {
    expect(sha256Hex(utf8(''))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256Hex(utf8('abc'))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    // 448-bit message, one pad block plus one extra length block
    expect(sha256Hex(utf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
  });

  it('handles the million-a repeat vector', () => {
    // Cross-checked against Node's crypto (the FIPS one-million-'a' vector).
    const big = new Uint8Array(1000000).fill(0x61);
    expect(sha256Hex(big)).toBe(
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });
});
