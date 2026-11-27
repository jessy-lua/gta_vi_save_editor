// SPDX-License-Identifier: Apache-2.0
// Tests for the editor core.
//
// The core modules are classic scripts so that index.html runs from disk
// without a build step. The same files are loaded here through a tiny shim so
// the tests exercise exactly the code the browser runs.
//
//   node tests/run-tests.mjs
//
// The tests read the real save files but never write to them.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const webapp = path.resolve(here, '..');
// The console writes the slot directory with a leading dash and bumps the
// version folder on every save, so neither part is hard coded. A slot is the
// directory that holds the story containers.
const SAVE_PARENT = process.env.GTA_SAVE_ROOT ||
  'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001';

function findSlot(parent) {
  if (!fs.existsSync(parent)) return parent;
  const names = fs.readdirSync(parent).filter(name => {
    const full = path.join(parent, name);
    return fs.statSync(full).isDirectory()
      && fs.readdirSync(full).some(entry => entry.startsWith('SARC'));
  });
  names.sort();
  return names.length ? path.join(parent, names[0]) : parent;
}

const SAVE_ROOT = findSlot(SAVE_PARENT);

// ---------------------------------------------------------------- shim

const storage = new Map();
globalThis.window = globalThis;
globalThis.localStorage = {
  getItem: key => (storage.has(key) ? storage.get(key) : null),
  setItem: (key, value) => storage.set(key, String(value)),
  removeItem: key => storage.delete(key)
};
globalThis.btoa = value => Buffer.from(value, 'binary').toString('base64');
globalThis.atob = value => Buffer.from(value, 'base64').toString('binary');

const CORE = [
  'js/core/namespace.js',
  'js/core/bytes.js',
  'js/core/cipher.js',
  'js/core/joaat.js',
  'js/core/json-source.js',
  'js/core/asav.js',
  'js/core/signature.js',
  'js/core/xbox-container.js',
  'js/core/settings.js',
  'js/core/profile.js',
  'js/core/story-slot.js',
  'js/core/jsav.js',
  'js/core/zip.js',
  'js/core/save-tree.js',
  'js/data/field-names.js'
];

for (const file of CORE) {
  const source = fs.readFileSync(path.join(webapp, file), 'utf8');
  vm.runInThisContext(source, { filename: file });
}

const GTA = globalThis.GTA;

// ---------------------------------------------------------------- harness

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (cause) {
    failures.push({ name, cause });
    console.log('  FAIL ' + name + '\n       ' + (cause && cause.message));
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ok   ' + name);
  } catch (cause) {
    failures.push({ name, cause });
    console.log('  FAIL ' + name + '\n       ' + (cause && cause.message));
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message || 'assertion failed');
}

function equal(actual, expected, message) {
  if (actual !== expected) {
    throw new Error((message || 'values differ') + ': expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
  }
}

// Lane position where the unpacker put the symbols of one byte: chunks of
// sixteen bytes are consumed back to front.
function symbolBase(payloadLength, offset) {
  const start = Math.floor(offset / GTA.cipher.CHUNK) * GTA.cipher.CHUNK;
  const size = Math.min(GTA.cipher.CHUNK, payloadLength - start);
  return (start + size - 1 - (offset - start)) * GTA.cipher.SYMBOLS_PER_BYTE;
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function readSave(...parts) {
  return new Uint8Array(fs.readFileSync(path.join(SAVE_ROOT, ...parts)));
}

// Newest version folder of a container, the one the game just wrote.
function latest(container) {
  const dir = path.join(SAVE_ROOT, container);
  if (!fs.existsSync(dir)) return 'v0';
  const versions = fs.readdirSync(dir)
    .map(name => /^v(\d+)$/.exec(name))
    .filter(Boolean)
    .map(match => Number(match[1]));
  versions.sort((a, b) => b - a);
  if (!versions.length) {
    const error = new Error('no version folder in ' + container);
    error.code = 'GTA_ASAV_LENGTH';
    throw error;
  }
  return 'v' + versions[0];
}

function hasSave() {
  return fs.existsSync(SAVE_ROOT);
}

console.log('\nsave root: ' + SAVE_ROOT + (hasSave() ? '' : '  (missing, file tests skipped)'));

// ------------------------------------------------------------------ joaat

console.log('\njoaat');

test('reproduces the published field name hashes', () => {
  const published = {
    '$0x0834e1d0': 'fHealth',
    '$0x45b925e3': 'fArmour',
    '$0x0c928991': 'Position',
    '$0xabb1e011': 'Items',
    '$0xb4ca9f4d': 'Properties',
    '$0x7e56d644': 'Vehicles',
    '$0x818f6f6d': 'Balance',
    '$0x928c3ffd': 'Progress',
    '$0x650b110b': 'relationshipLevel',
    '$0x00ba555f': 'closedCaptions',
    '$0x17d82a47': 'display',
    '$0x23683a0d': 'controls',
    '$0x25584db6': 'camera',
    '$0xb80c6ae8': 'audio',
    '$0x944fa9d9': 'hud',
    '$0xf9713d90': 'aimAcceleration'
  };
  for (const [key, name] of Object.entries(published)) {
    const id = GTA.hashKeyToId(key);
    equal(GTA.joaat(name).toString(16).padStart(8, '0'), id, 'hash of ' + name);
  }
});

test('is case sensitive', () => {
  assert(GTA.joaat('fHealth') !== GTA.joaat('fhealth'), 'casing must change the hash');
});

test('every dictionary entry hashes to its own key', () => {
  for (const [key, name] of Object.entries({ ...GTA.fieldNames.VERIFIED, ...GTA.fieldNames.RESOLVED })) {
    const id = GTA.hashKeyToId(key);
    equal(GTA.joaat(name).toString(16).padStart(8, '0'), id, 'dictionary entry ' + key + ' (' + name + ')');
  }
});

// ------------------------------------------------------------- json source

console.log('\njson source');

const SAMPLE = '{\r\n\t"a": 1,\r\n\t"b": {\r\n\t\t"c": true\r\n\t}\r\n}';

test('parses and records spans', () => {
  const { value, nodes } = GTA.jsonSource.parseWithSpans(SAMPLE);
  equal(value.a, 1);
  equal(value.b.c, true);
  const node = nodes.get(GTA.jsonSource.pathKey(['a']));
  equal(SAMPLE.slice(node.start, node.end), '1');
});

test('rejects invalid json', () => {
  let threw = false;
  try {
    GTA.jsonSource.parseWithSpans('{"a":}');
  } catch {
    threw = true;
  }
  assert(threw, 'invalid JSON must throw');
});

test('a shorter value is padded back to the original length', () => {
  const result = GTA.jsonSource.applyEdits(SAMPLE, [{ pointer: '/a', value: 0 }]);
  equal(result.text.length, SAMPLE.length, 'length must not change');
  equal(JSON.parse(result.text).a, 0);
});

test('a longer value borrows whitespace', () => {
  const result = GTA.jsonSource.applyEdits(SAMPLE, [{ pointer: '/a', value: 123456 }]);
  equal(result.text.length, SAMPLE.length, 'length must not change');
  equal(JSON.parse(result.text).a, 123456);
});

test('an impossible growth is reported, not silently truncated', () => {
  const tiny = '{"a":1}';
  let code = null;
  try {
    GTA.jsonSource.applyEdits(tiny, [{ pointer: '/a', value: 123456789012345678901234567890 }]);
  } catch (cause) {
    code = cause.code;
  }
  equal(code, 'GTA_JSON_NO_ROOM');
});

test('a group value cannot be replaced wholesale', () => {
  let code = null;
  try {
    GTA.jsonSource.applyEdits(SAMPLE, [{ pointer: '/b', value: 1 }]);
  } catch (cause) {
    code = cause.code;
  }
  equal(code, 'GTA_JSON_PATH_GROUP');
});

test('a missing path is reported', () => {
  let code = null;
  try {
    GTA.jsonSource.applyEdits(SAMPLE, [{ pointer: '/nope', value: 1 }]);
  } catch (cause) {
    code = cause.code;
  }
  equal(code, 'GTA_JSON_PATH_MISSING');
});

test('string and boolean values survive a round trip', () => {
  const source = '{"s":"hello","b":false}';
  const result = GTA.jsonSource.applyEdits(source, [
    { pointer: '/s', value: 'world' },
    { pointer: '/b', value: true }
  ]);
  equal(result.text.length, source.length);
  equal(JSON.parse(result.text).s, 'world');
  equal(JSON.parse(result.text).b, true);
});

// ------------------------------------------------------------------ asav

console.log('\nasav');

test('rejects a block without the signature', () => {
  let code = null;
  try {
    GTA.asav.parseAsav(new Uint8Array(400));
  } catch (cause) {
    code = cause.code;
  }
  equal(code, 'GTA_ASAV_MAGIC');
});

test('rejects a replacement of a different length', () => {
  const block = new Uint8Array(0x170 + 8);
  new DataView(block.buffer).setUint32(0, 0x56415341, true);
  new DataView(block.buffer).setUint32(20, 0x170, true);
  let code = null;
  try {
    GTA.asav.replacePayload(block, new Uint8Array(4));
  } catch (cause) {
    code = cause.code;
  }
  equal(code, 'GTA_ASAV_LENGTH');
});

if (hasSave()) {
  const settingsBlock = readSave('SettingsProfileSettings~0b4e25fca06268d0', latest('SettingsProfileSettings~0b4e25fca06268d0'), '0');
  const playerBlock = readSave('Player~333dc56ddffd8ea0', latest('Player~333dc56ddffd8ea0'), '0');
  const storyBlock = readSave('SARC0015~f3ad35e1a05a7da0', latest('SARC0015~f3ad35e1a05a7da0'), '0');

  test('reads the settings block header', () => {
    const header = GTA.asav.parseAsav(settingsBlock);
    equal(header.kind, 2);
    equal(header.kindId, 'settings');
    equal(header.name, 'Profile Settings');
    equal(header.asciiName, 'SettingsProfileSettings');
    equal(header.effectiveOffset, 0x170);
    equal(header.payload.length, settingsBlock.length - 0x170);
  });

  test('reads the player block header', () => {
    const header = GTA.asav.parseAsav(playerBlock);
    equal(header.kind, 3);
    equal(header.kindId, 'profile');
    equal(header.name, 'Player');
  });

  test('reads the story block header and detects the encrypted body', () => {
    const header = GTA.asav.parseAsav(storyBlock);
    equal(header.kind, 1);
    equal(header.kindId, 'story');
    equal(header.effectiveOffset, 0x180, 'the story body starts after a 16 byte nonce');
    const story = GTA.storySlot.inspect(header.payload);
    assert(story.encrypted, 'the story body must be reported as encrypted');
    assert(story.entropy > 7.9, 'entropy must be near 8 bits per byte');
  });

  test('decodes the story body into three bit symbols', () => {
    const header = GTA.asav.parseAsav(storyBlock);
    const lanes = GTA.cipher.decode(header.payload);
    equal(lanes.low.length, header.payload.length * GTA.cipher.SYMBOLS_PER_BYTE, 'six symbols per byte');
    equal(lanes.high.length, lanes.low.length);
    let small = 0;
    for (const value of lanes.low) if (value < 8) small++;
    equal(small, lanes.low.length, 'every decoded symbol must fit in three bits');
  });

  test('story symbols pack back into the original body', () => {
    const header = GTA.asav.parseAsav(storyBlock);
    const lanes = GTA.cipher.decode(header.payload);
    const rebuilt = GTA.cipher.encode(lanes, header.payload.length);
    assert(bytesEqual(rebuilt, header.payload), 'the round trip must reproduce the body');
  });

  test('story values are plain numbers the panel can list', () => {
    const header = GTA.asav.parseAsav(storyBlock);
    const total = GTA.storySlot.total(header.payload);
    equal(total, header.payload.length * GTA.storySlot.VALUES_PER_BYTE,
      'every packed byte holds three reads in each lane');
    equal(GTA.storySlot.inspect(header.payload).count, total, 'the panel must report the value count');
    const rows = GTA.storySlot.values(header.payload, { limit: 60 });
    equal(rows.length, 60, 'the first page must be filled');
    const lanes = GTA.cipher.decode(header.payload);
    for (const row of rows) {
      assert(Number.isInteger(row.value) && row.value <= GTA.storySlot.VALUE_MAX,
        'the value must be a small whole number');
      equal(row.type, 'number', 'every story value is a number');
      equal(row.hash, GTA.storySlot.hashOf(row.index), 'every row must carry its own key');
      // The value is the pair of symbols the unpacker emits for that read.
      const lane = row.lane === 'high' ? lanes.high : lanes.low;
      const at = symbolBase(header.payload.length, row.offset) + row.slot * 2;
      equal(row.value, lane[at] + 8 * lane[at + 1], 'the value must match the decoder');
    }
    equal(rows[1].index, 1, 'rows are numbered by value');
    equal(rows[0].hash, '$0x00000000', 'the key is the place of the value');
    equal(rows[15].hash, '$0x0000000f', 'the key is written as eight hex digits');
    equal(rows[5].offset, 0, 'six values share one packed byte');
    equal(rows[6].offset, 1, 'the seventh value sits in the next byte');
    const next = GTA.storySlot.values(header.payload, { limit: 60, from: 60 });
    equal(next[0].index, 60, 'the page must start where the last one ended');
  });

  test('story values can be filtered by their number', () => {
    const header = GTA.asav.parseAsav(storyBlock);
    const first = GTA.storySlot.values(header.payload, { limit: 4 })[0];
    const found = GTA.storySlot.values(header.payload, { limit: 4, filter: String(first.value) });
    assert(found.length > 0, 'the filter must find the value it was given');
    assert(found.every(row => row.value === first.value), 'every found row must hold that number');
  });

  test('story value patches keep the body length', () => {
    const header = GTA.asav.parseAsav(storyBlock);
    const before = GTA.storySlot.values(header.payload, { limit: 8 });
    // A value is only reproducible when some byte of the table carries it in the
    // same read of the same lane, so the target is taken from a value the body
    // already holds in that shape.
    const wide = GTA.storySlot.values(header.payload, { limit: 400 });
    const origin = wide.find(row => row.slot === before[1].slot && row.lane === before[1].lane
      && row.value !== before[1].value) || before[1];
    const target = origin.value;
    const packed = GTA.storySlot.applyPatches(header.payload, [{ index: 1, value: target }]);
    equal(packed.length, header.payload.length, 'the patched body keeps its length');
    const after = GTA.storySlot.values(packed, { limit: 8 });
    equal(after[1].value, target, 'the patched value must read back');
    equal(after[6].value, before[6].value, 'another byte must keep its value');
    equal(after[7].value, before[7].value, 'that byte must keep its other values too');
  });

  test('replacing the payload keeps every other byte identical', () => {
    const header = GTA.asav.parseAsav(settingsBlock);
    const replacement = new Uint8Array(header.payload.length);
    replacement.set(header.payload);
    replacement[0] = replacement[0] ^ 0xff;
    const rebuilt = GTA.asav.replacePayload(settingsBlock, replacement);
    equal(rebuilt.length, settingsBlock.length);
    assert(bytesEqual(rebuilt.subarray(0, header.effectiveOffset), settingsBlock.subarray(0, header.effectiveOffset)),
      'the header must not change');
    assert(bytesEqual(rebuilt.subarray(header.effectiveOffset), replacement), 'the payload must be replaced');
  });
}

// --------------------------------------------------------------- manifest

console.log('\ncontainer manifest');

test('reads the manifest names', () => {
  const settingsVersion = latest('SettingsProfileSettings~0b4e25fca06268d0');
  const manifest = new Uint8Array(fs.readFileSync(path.join(SAVE_ROOT, 'SettingsProfileSettings~0b4e25fca06268d0', settingsVersion, 'manifest')));
  const names = GTA.xboxContainer.parseManifest(manifest);
  equal(names.length, 4);
  equal(names[0], 'SettingsProfileSettings');
  equal(names[2], 'Save Game Data');
  equal(names[3], 'Save Game Header');
});

// ---------------------------------------------------------------- settings

console.log('\nsettings');

if (hasSave()) {
  const settingsBlock = readSave('SettingsProfileSettings~0b4e25fca06268d0', latest('SettingsProfileSettings~0b4e25fca06268d0'), '0');
  const header = GTA.asav.parseAsav(settingsBlock);
  const text = GTA.bytes.text(header.payload);
  const names = GTA.fieldNames.createNames();
  const inspected = GTA.settings.inspect(text, names);

  test('parses the settings payload', () => {
    assert(inspected.rows.length > 150, 'expected a few hundred rows, got ' + inspected.rows.length);
    assert(inspected.groups.length > 5, 'expected several groups');
  });

  test('labels the known sections', () => {
    const groups = inspected.groups.map(group => group.labelPath);
    for (const expected of ['audio', 'camera', 'controls', 'display', 'general']) {
      assert(groups.some(path => path.endsWith(' / ' + expected) || path === expected),
        'missing group ' + expected + ' in ' + JSON.stringify(groups));
    }
  });

  test('a value edit keeps the payload byte length', () => {
    const row = inspected.rows.find(r => r.key === '$0xee190b4e' && r.type === 'number');
    assert(row, 'sfxLevel row not found');
    const result = GTA.jsonSource.applyEdits(text, [{ pointer: row.pointer, value: 3 }]);
    equal(result.text.length, text.length, 'payload length must not change');
    const reparsed = JSON.parse(result.text);
    const readBack = reparsed['$0x8c1c3948']['$0xb80c6ae8']['$0xee190b4e'];
    equal(readBack, 3, 'the edited value must be readable');
  });

  test('a boolean edit keeps the payload byte length', () => {
    const row = inspected.rows.find(r => r.key === '$0x9f76778b' && r.type === 'boolean');
    assert(row, 'a boolean row was not found');
    const result = GTA.jsonSource.applyEdits(text, [{ pointer: row.pointer, value: !row.value }]);
    equal(result.text.length, text.length);
  });

  test('the rebuilt block is byte identical apart from the payload', () => {
    const row = inspected.rows.find(r => r.key === '$0xee190b4e' && r.type === 'number');
    const result = GTA.jsonSource.applyEdits(text, [{ pointer: row.pointer, value: 7 }]);
    const rebuilt = GTA.asav.replacePayload(settingsBlock, GTA.bytes.utf8(result.text));
    equal(rebuilt.length, settingsBlock.length, 'the block length must not change');
    const reparsed = GTA.asav.parseAsav(rebuilt);
    equal(reparsed.payload.length, header.payload.length, 'the payload length must not change');
    equal(GTA.bytes.text(reparsed.payload).length, text.length);
  });
}

// ----------------------------------------------------------------- profile

console.log('\nprofile');

const PLAYER = 'Player~333dc56ddffd8ea0';

if (hasSave()) {
  const playerBlock = readSave(PLAYER, latest(PLAYER), '0');
  const header = GTA.asav.parseAsav(playerBlock);
  const profile = GTA.profile.inspect(header.payload);

  test('reads the property table', () => {
    // The game adds properties as the story progresses, so the count grows
    // between saves. What must stay true is that the table is read in full.
    assert(profile.entries.length >= 11, 'expected the known properties, got ' + profile.entries.length);
    equal(profile.tableStart, 36);
    assert(profile.entries[0].targetInRange, 'the first target offset must be inside the block');
  });

  test('patching a word keeps the block length', () => {
    const patched = GTA.profile.patchU32(profile.payload, 0x10, 99);
    equal(patched.length, profile.payload.length);
    equal(new DataView(patched.buffer).getUint32(0x10, true), 99);
  });
}

// -------------------------------------------------------------- save tree

console.log('\nsave tree');

test('groups containers and versions', () => {
  const files = [
    { path: 'Player~333dc56ddffd8ea0/v17/manifest', size: 58 },
    { path: 'Player~333dc56ddffd8ea0/v17/0', size: 2012 },
    { path: 'Player~333dc56ddffd8ea0/v17/1', size: 296 },
    { path: 'SARC0015~f3ad35e1a05a7da0/v3/manifest', size: 62 },
    { path: 'SARC0015~f3ad35e1a05a7da0/v3/0', size: 256320 },
    { path: 'not-a-container/readme.txt', size: 10 }
  ];
  const containers = GTA.saveTree.groupContainers(files);
  equal(containers.length, 2);
  equal(containers[0].base, 'Player');
  equal(containers[0].versions.length, 1);
  equal(containers[0].versions[0].files.length, 3);
});

// ------------------------------------------------------------------- jsav

console.log('\njsav');

const { makeSyntheticJsav } = await import('./synthetic-jsav.mjs');

test('parses a synthetic story save', () => {
  const jsav = GTA.jsav.parseJsav(makeSyntheticJsav());
  equal(jsav.version, 3);
  equal(jsav.codeCount, 1);
  equal(jsav.scriptCount, 1);
  equal(jsav.blocks.length, 2);
});

test('finds the labelled gameplay fields', () => {
  const jsav = GTA.jsav.parseJsav(makeSyntheticJsav());
  const rows = GTA.jsav.editableFields(jsav);
  const labels = rows.map(row => row.label).sort();
  equal(labels.join(','), 'Armour,Balance,Health');
  equal(rows.find(row => row.label === 'Health').value, 130);
});

test('rejects a file that is not JSAV', () => {
  let threw = false;
  try {
    GTA.jsav.parseJsav(new Uint8Array(64));
  } catch {
    threw = true;
  }
  assert(threw, 'a non JSAV file must be rejected');
});

test('an edit keeps the block length and survives a rebuild', () => {
  const jsav = GTA.jsav.parseJsav(makeSyntheticJsav());
  const row = GTA.jsav.editableFields(jsav).find(row => row.label === 'Health');
  const edits = GTA.jsav.buildEdits(jsav, { [row.key + '@' + row.blockIndex]: 200 });
  equal(edits.length, 1);
  equal(edits[0].draft.length, jsav.blocks[edits[0].blockIndex].length, 'the block must keep its length');
  const memory = GTA.jsav.rebuild(jsav, edits);
  equal(memory.length, jsav.memory.length, 'the file must keep its length');
  const check = GTA.jsav.parseJsav(memory);
  const edited = GTA.jsav.editableFields(check).find(row => row.label === 'Health');
  equal(edited.value, 200);
});

test('an edit that cannot fit is refused', () => {
  const jsav = GTA.jsav.parseJsav(makeSyntheticJsav());
  const row = GTA.jsav.editableFields(jsav).find(row => row.label === 'Health');
  let threw = false;
  try {
    GTA.jsav.buildEdits(jsav, { [row.key + '@' + row.blockIndex]: 123456789 });
  } catch {
    threw = true;
  }
  assert(threw, 'a value that does not fit must be refused');
});

// -------------------------------------------------------------------- zip

console.log('\nzip');

await testAsync('writes and reads an archive', async () => {
  const files = new Map([
    ['xbox-backup.json', GTA.bytes.utf8('{"schema":"saveglass.raw-backup.v2"}')],
    ['SARC0015/Save Game Data', makeSyntheticJsav()],
    ['SARC0015/Save Game Header', GTA.bytes.utf8('header')]
  ]);
  const archive = GTA.zip.writeZip(files);
  equal(archive[0], 0x50);
  const read = await GTA.zip.readZip(archive);
  equal(read.size, 3);
  assert(GTA.bytes.equal(read.get('SARC0015/Save Game Data'), files.get('SARC0015/Save Game Data')),
    'the story block must survive the round trip');
});

await testAsync('finds the story slots in an archive', async () => {
  const files = new Map([
    ['SARC0015/Save Game Data', makeSyntheticJsav()],
    ['SARC0015/Save Game Header', GTA.bytes.utf8('header')]
  ]);
  const slots = GTA.zip.findStorySlots(files);
  equal(slots.length, 1);
  equal(slots[0].slot, 'SARC0015');
  equal(slots[0].isJsav, true);
});

// --------------------------------------------------------------- signature

console.log('\nsave signature');

const CONTAINERS = [
  ['Player~333dc56ddffd8ea0', latest('Player~333dc56ddffd8ea0')],
  ['SARC0015~f3ad35e1a05a7da0', latest('SARC0015~f3ad35e1a05a7da0')],
  ['SettingsProfileSettings~0b4e25fca06268d0', latest('SettingsProfileSettings~0b4e25fca06268d0')]
];

test('the hash of the real save blocks matches the hash in the header', () => {
  if (!hasSave()) return;
  for (const [container, version] of CONTAINERS) {
    const data = readSave(container, version, '0');
    const header = readSave(container, version, '1');
    equal(header.length, GTA.signature.HEADER_SIZE, container + ' header size');
    const stored = GTA.bytes.u32(header, GTA.signature.FIELD.dataHash);
    equal(GTA.signature.dataHash(data), stored, container + ' data hash');
  }
});

test('the header hash of the real save headers verifies', () => {
  if (!hasSave()) return;
  for (const [container, version] of CONTAINERS) {
    const data = readSave(container, version, '0');
    const header = readSave(container, version, '1');
    const result = GTA.signature.verify(header, data);
    equal(result.ok, true, container + ' signature: ' + JSON.stringify(result));
  }
});

test('a changed data block breaks the signature', () => {
  if (!hasSave()) return;
  const settings = 'SettingsProfileSettings~0b4e25fca06268d0';
  const data = readSave(settings, latest(settings), '0');
  const header = readSave(settings, latest(settings), '1');
  const edited = new Uint8Array(data);
  edited[400] = edited[400] ^ 0x01;
  const result = GTA.signature.verify(header, edited);
  equal(result.dataOk, false, 'the data hash must change');
});

test('resigning produces a header the game would accept', () => {
  if (!hasSave()) return;
  const settings = 'SettingsProfileSettings~0b4e25fca06268d0';
  const data = readSave(settings, latest(settings), '0');
  const header = readSave(settings, latest(settings), '1');
  const edited = new Uint8Array(data);
  edited[400] = edited[400] ^ 0x01;
  const resigned = GTA.signature.resign(header, edited);
  equal(resigned.length, header.length, 'the header must keep its length');
  equal(GTA.signature.verify(resigned, edited).ok, true, 'the rebuilt signature must verify');
});

test('the header keeps the fields the game reads', () => {
  if (!hasSave()) return;
  const story = 'SARC0015~f3ad35e1a05a7da0';
  const header = readSave(story, latest(story), '1');
  const info = GTA.signature.describe(header);
  equal(info.version, 6, 'version');
  equal(info.dataSize, 256320, 'data size');
  equal(info.name, '(Autosave) Prologue', 'save name');
});

// ------------------------------------------------------------------ report

console.log('\n' + passed + ' passed, ' + failures.length + ' failed');if (failures.length) {
  for (const failure of failures) console.log('  - ' + failure.name + ': ' + failure.cause.message);
  process.exit(1);
}
