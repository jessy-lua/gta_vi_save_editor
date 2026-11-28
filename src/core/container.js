// The container layer: native Victory slot folders, portable StorySave
// (.viss) archives and the raw/decoded single-file representations.
//
// A Victory slot lives at `SARCnnnn~hash/vN/` holding a `manifest` and
// numbered blobs (`0` = Save Game Data ASAV, `1` = Save Game Header, …).
// A .viss archive is the portable equivalent: manifest + blobs + SHA-256.

import { sha256, sha256Hex, concat, u32, utf8, equal } from './bytes.js';
import { slotOk, metadata, sideHeader } from './story.js';

function readUtf16Z(data, at, maxBytes) {
  let out = '';
  for (let i = at; i < at + maxBytes - 1; i += 2) {
    const code = data[i] | (data[i + 1] << 8);
    if (!code) break;
    out += String.fromCharCode(code);
  }
  return out;
}

const DATA_NAME = 'Save Game Data';
const HEADER_NAME = 'Save Game Header';
const SIZE_LIMIT = 32 * 1024 * 1024;
const ARCHIVE_MAGIC = utf8('VISTOR01');

// ---------------------------------------------------------------- manifest

/** Length-prefixed UTF-8 name list, as stored in the manifest blob. */
export function encodeManifest(names) {
  return concat(names.flatMap(name => {
    const bytes = utf8(name);
    const head = new Uint8Array(4);
    new DataView(head.buffer).setUint32(0, bytes.length, true);
    return [head, bytes];
  }));
}

export function parseManifest(bytes) {
  const names = [];
  let at = 0;
  while (at < bytes.length) {
    if (at + 4 > bytes.length || names.length >= 258) {
      throw new Error('Malformed provider manifest.');
    }
    const n = u32(bytes, at);
    at += 4;
    if (n > 65536 || at + n > bytes.length) throw new Error('Invalid manifest string length.');
    names.push(new TextDecoder('utf-8').decode(bytes.subarray(at, at + n)));
    at += n;
  }
  if (names.length < 2) throw new Error('Missing provider container or display name.');
  return names;
}

// ------------------------------------------------------------ slot validation

/**
 * Validate a parsed slot (names + blobs) and attach its metadata. Story
 * blocks get the full story metadata (and the strict slot-name agreement
 * check); settings and player blocks describe themselves from their ASAV
 * header, since their container names are not SARC slots.
 */
export function validateSlot(names, blobs) {
  if (blobs.length !== names.length - 2 || !names.includes(DATA_NAME, 2) ||
      !names.includes(HEADER_NAME, 2) || new Set(names.slice(2)).size !== blobs.length) {
    throw new Error('Missing or duplicate paired story blobs.');
  }
  if (blobs.reduce((s, b) => s + b.length, 0) > SIZE_LIMIT) {
    throw new Error('Container exceeds size limit.');
  }
  const data = blobs[names.indexOf(DATA_NAME, 2) - 2];
  const head = blobs[names.indexOf(HEADER_NAME, 2) - 2];
  if (!equal(sideHeader(data, head), head)) {
    throw new Error('Save Game Header checksum or metadata mismatch.');
  }
  const meta = describeBlock(data, names[0]);
  return { names, blobs, data, head, meta };
}

/** Metadata for any ASAV block kind, used by the container layer. */
export function describeBlock(data, containerName) {
  if (u32(data, 8) === 1 && u32(data, 12) === 3) {
    const meta = metadata(data);
    if (meta.slot !== containerName) {
      throw new Error('Provider slot disagrees with the ASAV slot.');
    }
    return meta;
  }
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    slot: containerName,
    title: readUtf16Z(data, 40, 256),
    savedUnixSeconds: dv.getBigUint64(32, true).toString(),
    completionPercent: null,
    storedBytes: data.length - 0x170,
    decodedBytes: data.length - 0x170,
    bytes: data.length,
    sha256: sha256Hex(data)
  };
}

// ------------------------------------------------------------------ archive

/** Encode a slot as a portable .viss archive. */
export function encodeArchive(slot) {
  const manifest = encodeManifest(slot.names);
  const head = new Uint8Array(12);
  const dv = new DataView(head.buffer);
  head.set(ARCHIVE_MAGIC, 0);
  dv.setUint32(8, manifest.length, true);
  const chunks = [head, manifest];
  for (const blob of slot.blobs) {
    const size = new Uint8Array(4);
    new DataView(size.buffer).setUint32(0, blob.length, true);
    chunks.push(size, blob);
  }
  const body = concat(chunks);
  return concat([body, sha256(body)]);
}

/** Decode a .viss archive into a validated slot. */
export function decodeArchive(bytes) {
  if (bytes.length < 48 || !bytes.subarray(0, 8).every((b, i) => b === ARCHIVE_MAGIC[i])) {
    throw new Error('Unsupported archive format.');
  }
  const body = bytes.subarray(0, bytes.length - 32);
  if (!equal(sha256(body), bytes.subarray(bytes.length - 32))) {
    throw new Error('Backup checksum mismatch.');
  }
  const manifestLength = u32(body, 8);
  if (manifestLength > 1024 * 1024 || manifestLength + 12 > body.length) {
    throw new Error('Invalid archive manifest.');
  }
  const names = parseManifest(body.subarray(12, 12 + manifestLength));
  const blobs = [];
  let at = 12 + manifestLength;
  for (let k = 2; k < names.length; k++) {
    if (at + 4 > body.length) throw new Error('Missing backup member.');
    const length = u32(body, at);
    at += 4;
    if (at + length > body.length) throw new Error('Truncated backup member.');
    blobs.push(body.subarray(at, at + length));
    at += length;
  }
  if (at !== body.length) throw new Error('Unexpected backup bytes.');
  return validateSlot(names, blobs);
}

/** Rebuild a slot around a new data block (title/display/slot changes). */
export function updateSlot(slot, data, display) {
  const names = [...slot.names];
  const blobs = [...slot.blobs];
  const old = names[0];
  names[0] = describeBlock(data, old).slot;
  if (display !== undefined) {
    if (display.length > 255 || display.isWellFormed?.() === false || display.includes('\0')) {
      throw new Error('Invalid provider display name.');
    }
    names[1] = display;
  } else if (names[1] === old) {
    names[1] = names[0];
  }
  blobs[names.indexOf(DATA_NAME, 2) - 2] = data;
  blobs[names.indexOf(HEADER_NAME, 2) - 2] = sideHeader(data, slot.head);
  return validateSlot(names, blobs);
}

// ------------------------------------------------------------------ victory

/** FNV-1a 64 of the slot name: the `SARCnnnn~hash` folder suffix. */
export function victoryName(slot) {
  let h = 0xcbf29ce484222325n;
  for (const c of utf8(slot)) {
    h = BigInt.asUintN(64, (h ^ BigInt(c)) * 0x100000001b3n);
  }
  return slot + '~' + h.toString(16).padStart(16, '0');
}

export function isVictorySlotName(name) {
  return /^SARC\d{4}(~[0-9a-f]{16})?$/.test(name);
}

/**
 * In-memory view of a victory version folder. `readFile(path)` must return
 * Uint8Array for the given relative path (platform layer provides it).
 */
export function readVictoryVersion(listFiles, readFile) {
  const manifestBytes = readFile('manifest');
  const names = parseManifest(manifestBytes);
  const blobs = [];
  for (let i = 0; i < names.length - 2; i++) {
    blobs.push(readFile(String(i)));
  }
  return validateSlot(names, blobs);
}

/**
 * Build the byte-level contents of a fresh victory version folder, keyed by
 * relative file name (platform layer writes them).
 */
export function buildVictoryVersion(slot) {
  const files = { manifest: encodeManifest(slot.names) };
  slot.blobs.forEach((blob, i) => { files[String(i)] = blob.slice(); });
  return files;
}

// ------------------------------------------------------- representation scan

/**
 * Detect the representation of a byte blob: .viss archive, story ASAV,
 * plain settings/player ASAV, or a JSAV document.
 */
export function detectRepresentation(bytes) {
  if (bytes.length >= 48 && bytes.subarray(0, 8).every((b, i) => b === ARCHIVE_MAGIC[i])) {
    return 'archive';
  }
  if (bytes.length >= 12 && bytes[0] === 0x4a && bytes[1] === 0x53 && bytes[2] === 0x41 && bytes[3] === 0x56) {
    return 'jsav';
  }
  if (bytes.length >= 0x190 && bytes[0] === 0x41 && bytes[1] === 0x53 &&
      bytes[2] === 0x41 && bytes[3] === 0x56) {
    const kind = u32(bytes, 8);
    return kind === 1 ? 'story-asav' : kind === 2 ? 'settings-asav' : kind === 3 ? 'player-asav' : 'asav';
  }
  return 'unknown';
}

export { SIZE_LIMIT, slotOk, metadata, sideHeader };
