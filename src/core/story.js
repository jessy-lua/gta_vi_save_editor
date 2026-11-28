// Story slot logic: metadata, the companion 296-byte Save Game Header,
// opening (decode → JSAV → field mapping) and sealing (patch → LZ4 →
// protect → sign).

import { u32, setU32, sha256Hex, concat, equal } from './bytes.js';
import { accumulateSigned, finish } from './joaat.js';
import { parseDocument, patchNumbers } from './jsav.js';
import { encodeBlock } from './lz4.js';
import { schema } from './schema.js';

const STORY_HEADER_SIZE = 0x170;
const ASAV_HEADER_HASH_SEED = 0x4bf672ed;

function jenkinsRange(data, seed = 0) {
  let h = seed >>> 0;
  for (const v of data) {
    h = (h + (v < 128 ? v : v - 256)) >>> 0;
    h = (h + (h << 10)) >>> 0; // h * 1025
    h = (h ^ (h >>> 6)) >>> 0;
  }
  return finish(h);
}

/** Checksum of a 0x170-byte ASAV header (bytes 352..356 excluded). */
export function asavHeaderHash(data) {
  const h = new Uint8Array(data.subarray(0, STORY_HEADER_SIZE));
  h.fill(0, 352, 356);
  return jenkinsRange(h, ASAV_HEADER_HASH_SEED);
}

const SLOT_PATTERN = /^SARC00(?:0[0-9]|1[0-5])$/;

export function slotOk(slot) {
  return SLOT_PATTERN.test(slot);
}

function assert(ok, message) {
  if (!ok) throw new Error(message);
}

/** Validate and describe the story ASAV header. */
export function metadata(a) {
  assert(a.length >= STORY_HEADER_SIZE + 48 && a[0] === 0x41 && a[1] === 0x53 &&
         a[2] === 0x41 && a[3] === 0x56, 'Expected a packed ASAV story file.');
  assert(u32(a, 4) === 2 && u32(a, 8) === 1 && u32(a, 12) === 3,
    'Unsupported ASAV version, kind or storage mode.');
  assert(u32(a, 16) === 384 && u32(a, 20) === STORY_HEADER_SIZE,
    'Unsupported ASAV header layout.');
  const stored = u32(a, 24) - STORY_HEADER_SIZE;
  const plainSize = u32(a, 28) - STORY_HEADER_SIZE;
  const dv = new DataView(a.buffer, a.byteOffset, a.byteLength);
  const fileLength = Number(dv.getBigUint64(360, true));
  assert(stored > 0 && plainSize >= 16 && plainSize <= 16 * 1024 * 1024 &&
         fileLength === a.length &&
         a.length === STORY_HEADER_SIZE + stored + 16 - (stored % 16) + 32,
    'Invalid story sizes or padding span.');
  assert(asavHeaderHash(a) === u32(a, 352), 'ASAV header checksum mismatch.');
  const slot = readAscii(a, 296, 8);
  assert(slotOk(slot) && a[304] === 0, 'Unsupported story slot name.');
  const title = readUtf16Z(a, 40, 256);
  const percent = dv.getFloat32(344, true);
  return {
    slot,
    title,
    savedUnixSeconds: dv.getBigUint64(32, true).toString(),
    completionPercent: Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : null,
    storedBytes: stored,
    decodedBytes: plainSize,
    bytes: a.length,
    sha256: sha256Hex(a)
  };
}

function readAscii(data, at, max) {
  let out = '';
  for (let i = at; i < at + max; i++) {
    if (!data[i]) break;
    out += String.fromCharCode(data[i]);
  }
  return out;
}

function readUtf16Z(data, at, maxBytes) {
  let out = '';
  for (let i = at; i < at + maxBytes - 1; i += 2) {
    const code = data[i] | (data[i + 1] << 8);
    if (!code) break;
    out += String.fromCharCode(code);
  }
  return out;
}

/**
 * The 296-byte Save Game Header describing the story data block. Without an
 * `original`, the header is reconstructed from the ASAV's own metadata (used
 * when only file `0` was loaded); with one, its metadata is preserved.
 */
export function sideHeader(a, original = null) {
  const b = original ? new Uint8Array(original) : new Uint8Array(296);
  assert(b.length === 296, 'Expected a 296-byte Save Game Header.');
  setU32(b, 0, 6);
  setU32(b, 4, a.length);
  setU32(b, 8, jenkinsRange(a));
  b.set(a.subarray(32, 40), 16);   // id (timestamp bytes)
  b.set(a.subarray(340, 344), 24); // slot
  b.set(a.subarray(24, 32), 28);   // previousSize + capacity
  b.set(a.subarray(40, 296), 36);  // UTF-16 title
  let h = 0;
  for (const [start, end] of [[16, 24], [36, 292], [24, 28], [28, 32], [32, 36], [8, 12]]) {
    h = jenkinsRange(b.subarray(start, end), h);
  }
  setU32(b, 12, h);
  return b;
}

/**
 * Open a story data block: verify the trailer, decode the body, parse the
 * JSAV document and map the editable fields. With `codec === null` only the
 * metadata is returned (transport/backup paths work without the tables).
 */
export function openStory(a, codec) {
  const meta = metadata(a);
  if (!codec) return { meta };
  assert(equal(codec.sign(a.subarray(0, a.length - 32)), a.subarray(a.length - 32)),
    'Story integrity trailer mismatch.');
  const { plain, padded } = codec.body.decode(a);
  const doc = parseDocument(plain);
  assert(equal(codec.body.crypt(padded), a.subarray(STORY_HEADER_SIZE, a.length - 32)),
    'Protected payload roundtrip mismatch.');
  return { meta, plain, doc, mapping: schema(doc) };
}

/** Pack, pad, protect and sign a plaintext JSAV under the given header. */
export function seal(header, plain, codec) {
  const packed = encodeBlock(plain);
  const pad = 16 - (packed.length % 16);
  const padded = new Uint8Array(packed.length + pad);
  padded.set(packed);
  padded.fill(pad, packed.length);
  setU32(header, 24, STORY_HEADER_SIZE + packed.length);
  setU32(header, 28, STORY_HEADER_SIZE + plain.length);
  return sealEncrypted(header, codec.body.crypt(padded), codec);
}

/** Sign an already-encrypted body under the given (368-byte) ASAV header. */
export function sealEncrypted(header, encrypted, codec) {
  if (header.length !== STORY_HEADER_SIZE) {
    throw new Error('Expected the 368-byte ASAV story header.');
  }
  const out = new Uint8Array(header);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  dv.setBigUint64(360, BigInt(STORY_HEADER_SIZE + encrypted.length + 32), true);
  setU32(out, 352, asavHeaderHash(out));
  const covered = concat([out, encrypted]);
  return concat([covered, codec.sign(covered)]);
}

/**
 * Apply metadata and field edits to a story slot. `opts.fields` maps field
 * names from the schema to new nonnegative integers; `opts.title`,
 * `opts.slot` and `opts.savedAt` (unix seconds string) edit the header.
 * Returns { data, changes, opened }.
 */
export function rebuild(original, codec, opened, opts) {
  const { meta, plain, doc, mapping } = opened;
  const header = new Uint8Array(original.subarray(0, STORY_HEADER_SIZE));
  const changes = [];
  const edits = [];
  const record = (field, before, after) => {
    if (before !== after) changes.push({ field, before, after });
  };

  for (const name of ['title', 'slot']) {
    const v = opts[name];
    if (v === undefined || v === meta[name]) continue;
    if (name === 'title') {
      assert(v && v.isWellFormed() && !/[\x00-\x1f]/.test(v) && v.length <= 127,
        'Title must contain 1–127 UTF-16 units with no control characters.');
      // Preserve bytes beyond the part occupied by the old or new title.
      const span = 40 + 2 * (Math.max(v.length, meta.title.length) + 1);
      header.fill(0, 40, span);
      for (let i = 0; i < v.length; i++) {
        const c = v.charCodeAt(i);
        header[40 + i * 2] = c & 0xff;
        header[40 + i * 2 + 1] = c >> 8;
      }
    } else {
      assert(slotOk(v), 'Use SARC0000 through SARC0015.');
      for (let i = 0; i < 8; i++) header[296 + i] = i < v.length ? v.charCodeAt(i) : 0;
      header[304] = 0;
    }
    record(name, meta[name], v);
  }
  if (opts.savedAt !== undefined) {
    const raw = String(opts.savedAt);
    assert(/^(0|[1-9]\d{0,11})$/.test(raw) && BigInt(raw) <= 253402300799n,
      'Save timestamp must be unsigned Unix seconds through year 9999.');
    new DataView(header.buffer, header.byteOffset, header.byteLength)
      .setBigUint64(32, BigInt(raw), true);
    record('savedUnixSeconds', meta.savedUnixSeconds, raw);
  }

  const funds = {};
  for (const [name, v] of Object.entries(opts.fields || {})) {
    const f = mapping.fields[name];
    assert(f, 'Field unavailable for this save: ' + name);
    assert(Number.isSafeInteger(v) && v >= f.min && v <= f.max,
      `Value outside field range for ${name}: ${v}`);
    if (v === f.value) continue;
    record(name, f.value, v);
    if (mapping.bindings[name]) {
      for (const path of mapping.bindings[name]) edits.push({ path, value: v });
    } else {
      funds[name] = v;
    }
  }
  if (Object.keys(funds).length) {
    const report = mapping.report();
    edits.push(...mapping.planFunds({ ...report.balances, ...funds }).changes);
  }

  if (!changes.length) return { data: original, changes, opened };
  const wanted = edits.length ? patchNumbers(doc, edits) : plain;
  const data = edits.length
    ? seal(header, wanted, codec)
    : sealEncrypted(header, original.subarray(STORY_HEADER_SIZE, original.length - 32), codec);
  const after = openStory(data, codec);
  assert(equal(after.plain, wanted), 'Decoded output differs from planned bytes.');
  for (const c of changes) {
    const got = after.meta[c.field] ?? after.mapping.fields[c.field]?.value;
    if (got !== c.after) throw new Error(`Edit verification failed for ${c.field}.`);
  }
  return { data, changes, opened: after };
}
