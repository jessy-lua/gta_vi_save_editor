// Container layer tests: manifests, victory names, .viss archives and
// representation detection.
import { describe, expect, it } from 'vitest';
import {
  encodeManifest, parseManifest, encodeArchive, decodeArchive,
  updateSlot, victoryName, detectRepresentation, validateSlot
} from '../src/core/container.js';
import { buildAsav } from '../src/core/asav.js';
import { verify } from '../src/core/signature.js';
import { sideHeader } from '../src/core/story.js';

function makeSlot() {
  const payload = utf8('{\r\n\t"$0x8c1c3948": {\r\n\t\t"$0x1141d443": 6\r\n\t}\r\n}');
  const data = buildAsav({ kind: 2, name: 'Settings', payload });
  const head = sideHeader(data);
  const names = ['SARC0002', 'SARC0002', 'Save Game Data', 'Save Game Header'];
  return validateSlot(names, [data, head]);
}

describe('manifest', () => {
  it('round-trips names', () => {
    const names = ['SARC0015', 'SARC0015', 'Save Game Data', 'Save Game Header'];
    expect(parseManifest(encodeManifest(names))).toEqual(names);
  });
});

describe('victory name', () => {
  it('computes the FNV-1a folder suffix (verified from a real save)', () => {
    expect(victoryName('SARC0015')).toBe('SARC0015~f3ad35e1a05a7da0');
    expect(victoryName('Player')).toBe('Player~333dc56ddffd8ea0');
  });
});

describe('viss archive', () => {
  it('round-trips a slot', () => {
    const slot = makeSlot();
    const back = decodeArchive(encodeArchive(slot));
    expect(back.names).toEqual(slot.names);
    expect(back.data).toEqual(slot.data);
    expect(back.head).toEqual(slot.head);
  });

  it('rejects a corrupted archive', () => {
    const slot = makeSlot();
    const bytes = encodeArchive(slot);
    bytes[20] ^= 0xff;
    expect(() => decodeArchive(bytes)).toThrow(/checksum/i);
  });

  it('updateSlot replaces the data block and re-signs the header', () => {
    const slot = makeSlot();
    const payload = utf8('{\r\n\t"$0x8c1c3948": {\r\n\t\t"$0x1141d443": 7\r\n\t}\r\n}');
    const data = buildAsav({ kind: 2, name: 'Settings', payload });
    const updated = updateSlot(slot, data);
    expect(verify(updated.head, updated.data).ok).toBe(true);
    expect(updated.meta.slot).toBe(slot.meta.slot);
  });
});

describe('representation detection', () => {
  it('recognizes archives, jsav and asav kinds', () => {
    const bytes = encodeArchive(makeSlot());
    expect(detectRepresentation(bytes)).toBe('archive');
    const block = buildAsav({ kind: 2, name: 'settings', payload: new Uint8Array(64) });
    expect(detectRepresentation(block)).toBe('settings-asav');
    expect(detectRepresentation(buildAsav({ kind: 3, name: 'player', payload: new Uint8Array(64) }))).toBe('player-asav');
    expect(detectRepresentation(new Uint8Array([1, 2, 3]))).toBe('unknown');
  });
});

describe('side header', () => {
  it('reconstructs the 296-byte header from the ASAV metadata', () => {
    const payload = utf8('{}');
    const data = buildAsav({ kind: 2, name: 'Settings', payload });
    const head = sideHeader(data);
    expect(head.length).toBe(296);
    expect(verify(head, data).ok).toBe(true);
  });
});

function utf8(s) { return new TextEncoder().encode(s); }
