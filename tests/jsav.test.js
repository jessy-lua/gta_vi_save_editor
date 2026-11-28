// Synthetic indexed JSAV document tests, plus the real fixture when present.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { parseDocument, patchNumbers, CODE_BLOCK_KEY } from '../src/core/jsav.js';

const FIXTURE = 'work/fixtures/story-plain.jsav';
const hasFixture = fs.existsSync(FIXTURE);

/** Build a minimal but valid JSAV v3 blob with one code block. */
function syntheticDoc(innerValue) {
  const block = { [CODE_BLOCK_KEY]: { $0x029bbf82: innerValue } };
  const blockJson = JSON.stringify(block);
  // Exact index-validated layout: the block token range must match the entry.
  const json = `{"CodeSaveBlocks":[${blockJson}],"ScriptSaveBlocks":[]}`;
  const body = utf8(json);
  const start = Math.ceil((16 + 20) / 16) * 16; // header + one 20-byte entry, 16-aligned
  const blockStart = start + '{"CodeSaveBlocks":['.length;
  const pad = (16 - ((start + body.length) % 16)) % 16;
  const out = new Uint8Array(start + body.length + pad);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x5641534a, true); // 'JSAV'
  dv.setUint32(4, 3, true);
  dv.setUint32(8, 1, true); // codes
  dv.setUint32(12, 0, true); // scripts
  // index entry: identity 0x029bbf82, version 1, then offset/size
  dv.setUint32(16, 0x029bbf82, true);
  dv.setUint32(20, 1, true);
  dv.setUint32(28, blockStart, true);
  dv.setUint32(32, blockJson.length, true);
  out.set(body, start);
  return out;
}

function utf8(s) { return new TextEncoder().encode(s); }

describe('jsav (synthetic)', () => {
  it('parses and maps number paths', () => {
    const doc = parseDocument(syntheticDoc({ a: 1, b: true, c: 'x' }));
    expect(doc.codes).toBe(1);
    expect(doc.scripts).toBe(0);
    const path = JSON.stringify(['CodeSaveBlocks', 0, CODE_BLOCK_KEY, '$0x029bbf82', 'a']);
    expect(doc.numbers.get(path).value).toBe(1);
    expect(doc.numbers.get(path).token).toBe('1');
  });

  it('patches a number and fixes the index offset', () => {
    const original = parseDocument(syntheticDoc({ a: 9, padding: 42 }));
    const path = ['CodeSaveBlocks', 0, CODE_BLOCK_KEY, '$0x029bbf82', 'a'];
    const out = patchNumbers(original, [{ path, value: 123456 }]);
    const reparsed = parseDocument(out);
    expect(reparsed.numbers.get(JSON.stringify(path)).value).toBe(123456);
    // index must still point at the moved block range
    const dv = new DataView(out.buffer);
    const start = 16 + 20;
    expect(dv.getUint32(28, true)).toBeGreaterThanOrEqual(start);
    expect(reparsed.entries[0].size).toBeGreaterThan(original.entries[0].size);
  });

  it('rejects ambiguous or unknown paths', () => {
    const doc = parseDocument(syntheticDoc({ a: 1 }));
    expect(() => patchNumbers(doc, [{ path: ['nope'], value: 1 }])).toThrow();
    expect(() => patchNumbers(doc, [{ path: ['CodeSaveBlocks', 0, CODE_BLOCK_KEY, '$0x029bbf82', 'a'], value: -1 }])).toThrow();
  });
});

describe.skipIf(!hasFixture)('jsav (real fixture)', () => {
  it('parses the 1 MB story document with index agreement', () => {
    const doc = parseDocument(new Uint8Array(fs.readFileSync(FIXTURE)));
    expect(doc.codes).toBe(38);
    expect(doc.scripts).toBe(44);
    expect(doc.numbers.size).toBeGreaterThan(100000);
  });

  it('patches a real token and reparses cleanly', () => {
    const doc = parseDocument(new Uint8Array(fs.readFileSync(FIXTURE)));
    const target = [...doc.numbers.values()].find(v => v.token === '15');
    const out = patchNumbers(doc, [{ path: target.path, value: 99999 }]);
    const reparsed = parseDocument(out);
    expect(reparsed.numbers.get(JSON.stringify(target.path)).value).toBe(99999);
    expect(out.length).toBe(doc.data.length); // same total size
  });
});
