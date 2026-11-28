// Settings profile tests: order-preserving parse, byte-length-balanced edits,
// and companion-header resigning. Uses a real fixture when present.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { SettingsDocument, sealSettings, openSettings } from '../src/core/settings.js';
import { verify } from '../src/core/signature.js';

const FIXTURE = 'work/fixtures/container-SettingsProfileSettings-0.asav';
const FIXTURE_HEAD = 'work/fixtures/container-SettingsProfileSettings-1.bin';
const hasFixture = fs.existsSync(FIXTURE);

// The design HTML's sample tree, with tab indentation like the real payload.
const SAMPLE = '{\r\n\t"$0x8c1c3948": {\r\n\t\t"$0x1141d443": 6,\r\n\t\t"$0xfd1f33fa": false,\r\n\t\t"$0x8372d0df": 0,\r\n\t\t"$0xd7019faa": {\r\n\t\t\t"$0x1141d443": 6\r\n\t\t}\r\n\t}\r\n}';

function firstLeaf(node, type, path = []) {
  if (node.type === type) return path;
  if (node.type !== 'object') return null;
  for (const c of node.children) {
    const found = firstLeaf(c, type, [...path, c.key]);
    if (found) return found;
  }
  return null;
}

describe('settings document', () => {
  it('parses preserving order and ranges', () => {
    const doc = new SettingsDocument(SAMPLE);
    expect(doc.root.children[0].key).toBe('$0x8c1c3948');
    expect(doc.node(['$0x8c1c3948', '$0x1141d443']).value).toBe(6);
    expect(doc.node(['$0x8c1c3948', '$0x1141d443']).raw).toBe('6');
  });

  it('edits keep the byte length and re-parse to the same value', () => {
    const doc = new SettingsDocument(SAMPLE);
    const boolPath = firstLeaf(doc.root, 'boolean');
    const out = doc.apply([{ path: boolPath, raw: 'true' }]); // false→true: +1 char
    expect(out.length).toBe(SAMPLE.length);
    expect(JSON.parse(out.replace(/\r?\n/g, '\n'))).toBeTruthy();
    const reparsed = new SettingsDocument(out);
    expect(reparsed.node(boolPath).value).toBe(true);
    // untouched leaves unchanged
    expect(reparsed.node(['$0x8c1c3948', '$0x1141d443']).raw).toBe('6');
  });

  it('borrows whitespace when a value grows a lot', () => {
    const doc = new SettingsDocument(SAMPLE);
    const numPath = firstLeaf(doc.root, 'number');
    const out = doc.apply([{ path: numPath, raw: '987654321' }]); // 1 → 9 chars
    expect(out.length).toBe(SAMPLE.length);
    const reparsed = new SettingsDocument(out);
    expect(reparsed.node(numPath).raw).toBe('987654321');
  });

  it('refuses when there is not enough padding whitespace', () => {
    const tight = '{"$0x112b5803":0}'; // almost no whitespace to borrow
    const doc = new SettingsDocument(tight);
    expect(() => doc.apply([{ path: ['$0x112b5803'], raw: '987654321' }])).toThrow();
  });

  it('rejects malformed raw tokens', () => {
    const doc = new SettingsDocument(SAMPLE);
    const boolPath = firstLeaf(doc.root, 'boolean');
    expect(() => doc.apply([{ path: boolPath, raw: '1' }])).toThrow();
    expect(() => doc.apply([{ path: ['$0x8c1c3948'], raw: 'true' }])).toThrow();
  });
});

describe.skipIf(!hasFixture)('settings (real fixture)', () => {
  it('opens the real block, edits and reseals', () => {
    const data = new Uint8Array(fs.readFileSync(FIXTURE));
    const head = new Uint8Array(fs.readFileSync(FIXTURE_HEAD));
    const { doc, block } = openSettings(data);
    expect(block.kind).toBe(2);
    const boolPath = firstLeaf(doc.root, 'boolean');
    const before = doc.node(boolPath).value;
    const json = doc.apply([{ path: boolPath, raw: before ? 'false' : 'true' }]);
    expect(json.length).toBe(doc.text.length);
    const sealed = sealSettings(data, head, json);
    expect(sealed.data.length).toBe(data.length);
    expect(verify(sealed.head, sealed.data).ok).toBe(true);
    const reopened = openSettings(sealed.data);
    expect(reopened.doc.node(boolPath).value).toBe(!before);
  });
});
