// Full story pipeline integration: decode → edit → seal, compared byte for
// byte against golden fixtures produced by the verified reference codec.
// Skipped when the fixtures (a real save's decoded artifacts) are absent.

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { createTables } from '../src/core/tables.js';
import { createCodec } from '../src/core/story-codec.js';
import { openStory, rebuild, metadata, sideHeader } from '../src/core/story.js';
import { encodeArchive, decodeArchive, parseManifest } from '../src/core/container.js';

const DIR = 'work/fixtures';
const required = ['story-slot-0.asav', 'story-header-1.bin', 'story-edited.asav', 'story-edited.viss', 'victory-manifest.bin'];
const hasFixtures = required.every(f => fs.existsSync(`${DIR}/${f}`));

describe.skipIf(!hasFixtures)('story pipeline (golden fixtures)', () => {
  const tables = createTables(new Uint8Array(fs.readFileSync('src/core/data/codec-tables.bin')));
  const codec = createCodec(tables);
  const data = () => new Uint8Array(fs.readFileSync(`${DIR}/story-slot-0.asav`));

  it('verifies the integrity trailer and decodes the body', () => {
    const meta = metadata(data());
    expect(meta.slot).toBe('SARC0015');
    expect(meta.completionPercent).toBeCloseTo(6.93, 2);
  });

  it('maps the editable fields (cash, stash, clocks, ammo)', () => {
    const opened = openStory(data(), codec);
    expect(opened.mapping.fields.clockHour).toBeTruthy();
    expect(opened.mapping.fields.stash.value).toBeGreaterThan(0);
    expect(Object.keys(opened.mapping.fields).some(k => k.startsWith('item.'))).toBe(true);
  });

  it('reconstructs the companion header byte for byte', () => {
    const head = new Uint8Array(fs.readFileSync(`${DIR}/story-header-1.bin`));
    expect(sideHeader(data(), head)).toEqual(head);
    expect(sideHeader(data())).toEqual(head);
  });

  it('seals an edited slot byte-identical to the reference codec', () => {
    const bytes = data();
    const opened = openStory(bytes, codec);
    const targets = {};
    for (const [name, f] of Object.entries(opened.mapping.fields)) targets[name] = f.value;
    targets.stash = Math.min(targets.stash + 77, 19999);
    targets.cash = Math.min(targets.cash + 11, 19999);
    targets.clockHour = 12;
    const result = rebuild(bytes, codec, opened, { fields: targets });
    const oracle = fs.readFileSync(`${DIR}/story-edited.asav`);
    expect(result.data).toEqual(new Uint8Array(oracle));
    // and it reopens with the new values
    const after = openStory(result.data, codec);
    expect(after.mapping.fields.stash.value).toBe(targets.stash);
    expect(after.mapping.fields.cash.value).toBe(targets.cash);
    expect(after.mapping.fields.clockHour.value).toBe(12);
  });

  it('archives the edited slot byte-identical to the reference .viss', () => {
    const names = parseManifest(new Uint8Array(fs.readFileSync(`${DIR}/victory-manifest.bin`)));
    const originalHead = new Uint8Array(fs.readFileSync(`${DIR}/story-header-1.bin`));
    const edited = new Uint8Array(fs.readFileSync(`${DIR}/story-edited.asav`));
    // The container rebuilds the 296-byte header around the edited data.
    const head = sideHeader(edited, originalHead);
    const slot = { names, blobs: [edited, head], data: edited, head, meta: metadata(edited) };
    const archive = encodeArchive(slot);
    expect(archive).toEqual(new Uint8Array(fs.readFileSync(`${DIR}/story-edited.viss`)));
    expect(decodeArchive(archive).data).toEqual(edited);
  });

  it('keeps the original bytes when nothing is edited', () => {
    const bytes = data();
    const opened = openStory(bytes, codec);
    const result = rebuild(bytes, codec, opened, {});
    expect(result.changes).toEqual([]);
    expect(result.data).toBe(bytes);
  });
});
