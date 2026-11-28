// Protection layer tests: block transform shape and counter-stream semantics.
import { describe, expect, it } from 'vitest';
import { makeBlockTransform, makeCounterStream } from '../src/core/protection.js';

// Deterministic dummy tables (the real ones are extracted data).
function dummyTables() {
  const inputMaps = [], mixTables = [], outputMaps = [];
  for (let i = 0; i < 16; i++) {
    const inMap = new Uint8Array(256);
    const mix = new Uint32Array(256);
    const outMap = new Uint8Array(256);
    for (let j = 0; j < 256; j++) {
      inMap[j] = (j + i * 7) & 0xff;
      mix[j] = (Math.imul(j + 1, 0x9e3779b1 + i)) >>> 0;
      outMap[j] = (j * 3 + i) & 0xff;
    }
    inputMaps.push(inMap);
    mixTables.push(mix);
    outputMaps.push(outMap);
  }
  const roundWords = new Uint32Array(56);
  for (let i = 0; i < 56; i++) roundWords[i] = Math.imul(i + 1, 0x85ebca6b) >>> 0;
  return { inputMaps, mixTables, roundWords, outputMaps };
}

describe('block transform', () => {
  it('is deterministic and maps 16 bytes to 16 bytes', () => {
    const transform = makeBlockTransform(dummyTables());
    const block = new Uint8Array(16).fill(0x5a);
    const a = transform(block);
    const b = transform(block);
    expect(a.length).toBe(16);
    expect(a).toEqual(b);
  });

  it('is injective over byte-value tables (distinct inputs, distinct outputs)', () => {
    // With these dummy maps the transform is invertible per construction of
    // the test data, but we only assert diffusion sanity here.
    const transform = makeBlockTransform(dummyTables());
    const a = transform(new Uint8Array(16).fill(0));
    const b = transform(new Uint8Array(16).fill(1));
    expect(a).not.toEqual(b);
  });

  it('validates table shapes', () => {
    const tables = dummyTables();
    expect(() => makeBlockTransform({ ...tables, inputMaps: tables.inputMaps.slice(0, 8) })).toThrow(TypeError);
    expect(() => makeBlockTransform({ ...tables, roundWords: new Uint32Array(4) })).toThrow(TypeError);
  });
});

describe('counter stream', () => {
  const transform = makeBlockTransform(dummyTables());
  const counter = new Uint8Array(16);
  counter[15] = 0xfe;

  function xor(a, b) {
    const out = new Uint8Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i];
    return out;
  }

  it('encrypts and decrypts with a fresh stream', () => {
    const message = new Uint8Array(100);
    for (let i = 0; i < 100; i++) message[i] = i & 0xff;
    const enc = makeCounterStream(transform, counter)(message);
    const dec = makeCounterStream(transform, counter)(enc);
    expect(dec).toEqual(message);
    expect(enc).not.toEqual(message);
  });

  it('restarts the keystream on every new stream instance', () => {
    // The story codec relies on this: decrypt then re-encrypt returns the
    // original bytes because both calls begin at the initial counter.
    const a = makeCounterStream(transform, counter);
    const b = makeCounterStream(transform, counter);
    const first = a(new Uint8Array(64).fill(0x11));
    const again = b(first);
    expect(again).toEqual(new Uint8Array(64).fill(0x11));
  });

  it('carries the counter across calls within one stream', () => {
    const message = new Uint8Array(70);
    for (let i = 0; i < 70; i++) message[i] = (i * 7) & 0xff;
    const s = makeCounterStream(transform, counter);
    const joined = s(message);
    const split = new Uint8Array(70);
    const s2 = makeCounterStream(transform, counter);
    split.set(s2(message.subarray(0, 33)), 0);
    split.set(s2(message.subarray(33)), 33);
    expect(joined).toEqual(split);
  });

  it('keystream blocks are the transform of the counter as it advances', () => {
    // Extract the raw keystream by XORing with zeros: block 0 is
    // transform(counter), block 1 is transform(counter+1).
    const zeros = new Uint8Array(32);
    const stream = makeCounterStream(transform, counter)(zeros);
    const k0 = stream.subarray(0, 16);
    const k1 = stream.subarray(16, 32);
    expect(k0).toEqual(transform(counter));
    const advanced = new Uint8Array(counter);
    advanced[15] = counter[15] + 1;
    expect(k1).toEqual(transform(advanced));
    void xor;
  });
});
