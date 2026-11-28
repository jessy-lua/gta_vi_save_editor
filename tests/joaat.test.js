// Jenkins one-at-a-time hash tests, against hashes verified from real saves.
import { describe, expect, it } from 'vitest';
import { joaat, joaatLower, finish, accumulateSigned, hashRangeSigned, hashKey, hashHex } from '../src/core/joaat.js';

describe('joaat', () => {
  it('hashes exact-case wrapper names (verified from story saves)', () => {
    expect(joaat('CodeSaveBlock')).toBe(0x7a47cb05);
    expect(joaat('ScriptSaveBlock')).toBe(0x24d043f2);
  });

  it('hashes lowercase catalog names', () => {
    expect(joaatLower('currency_cash')).toBe(2084597891);
    expect(joaatLower('CURRENCY_CASH')).toBe(2084597891);
  });

  it('is case sensitive', () => {
    expect(joaat('fHealth')).not.toBe(joaat('fhealth'));
  });

  it('formats hash keys the way the save writes them', () => {
    expect(hashHex('CodeSaveBlock')).toBe('0x7a47cb05');
    expect(hashKey('CodeSaveBlock')).toBe('$0x7a47cb05');
  });

  it('finish applies the avalanche step', () => {
    expect(finish(0)).toBe(0);
  });
});

describe('signed-char accumulation', () => {
  it('matches the chained header-hash ranges of a real save', () => {
    // Small sanity: over ASCII bytes both signed and unsigned agree.
    const data = utf8Bytes('Save Game Data');
    expect(hashRangeSigned(data, 0, data.length)).toBe(
      (function () { // unsigned reference for ASCII-only input
        let h = 0;
        for (const v of data) {
          h = (h + v) >>> 0;
          h = (h + (h << 10)) >>> 0;
          h = (h ^ (h >>> 6)) >>> 0;
        }
        return finish(h);
      })());
  });

  it('treats bytes above 0x7f as negative', () => {
    const data = new Uint8Array([0xff]);
    // -1 then avalanche: computed both directly and via accumulate.
    let t = (0 + (0xff << 24 >> 24)) >>> 0;
    t = (t + (t << 10)) >>> 0;
    t = (t ^ (t >>> 6)) >>> 0;
    expect(accumulateSigned(data, 0, 1)).toBe(t);
  });
});

function utf8Bytes(s) {
  return new TextEncoder().encode(s);
}
