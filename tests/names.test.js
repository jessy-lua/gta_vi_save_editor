// Hash-name dictionary tests.
import { describe, expect, it } from 'vitest';
import { lookup, displayName, normalizeId } from '../src/core/names.js';
import namesJson from '../src/data/hash-names.json' with { type: 'json' };

describe('names', () => {
  it('normalizes key shapes', () => {
    expect(normalizeId('$0x80cbcb44')).toBe('80cbcb44');
    expect(normalizeId('0x80cbcb44')).toBe('80cbcb44');
    expect(normalizeId('80CBCB44')).toBe('80cbcb44');
    expect(normalizeId('nope')).toBe(null);
  });

  it('resolves an entry that ships in the dictionary', () => {
    const [hash] = Object.keys(namesJson);
    const expected = namesJson[hash][0];
    expect(lookup(hash)).toEqual({ name: expected, rank: namesJson[hash][1], source: namesJson[hash][2] });
    expect(displayName(hash).name).toBe(expected);
  });

  it('returns null for unknown hashes', () => {
    expect(lookup('deadbeef')).toBe(null);
    expect(displayName('deadbeef')).toBe(null);
  });
});
