// The "ASAV" block container used by the connected storage save layout.
//
// Every "Save Game Data" block starts with a 368 byte (0x170) ASAV header
// carrying the payload offset, block length, timestamp, the block name in two
// encodings and an opaque 8 byte blob identifier. The identifier is not any
// known checksum, so it is treated as opaque and never rewritten.

import { u32, setU32, hex, readUtf16, readAscii } from './bytes.js';

export const HEADER_SIZE = 0x170; // 368
export const MAGIC = 0x56415341; // 'ASAV' little endian

// Block kinds observed in real GTA VI containers.
export const KINDS = {
  1: { id: 'story', label: 'Story slot', note: 'Encrypted at rest.' },
  2: { id: 'settings', label: 'Settings profile', note: 'Plain JSON payload.' },
  3: { id: 'profile', label: 'Player profile', note: 'Binary property table.' }
};

export function isAsav(data) {
  return data && data.length >= HEADER_SIZE && u32(data, 0) === MAGIC;
}

export function parseAsav(data) {
  if (!data || data.length < HEADER_SIZE) {
    throw Object.assign(new Error('The block is too small to be an ASAV container.'),
      { code: 'GTA_ASAV_TRUNCATED' });
  }
  if (u32(data, 0) !== MAGIC) {
    throw Object.assign(new Error('The block does not start with the ASAV signature.'),
      { code: 'GTA_ASAV_MAGIC' });
  }
  const version = u32(data, 4);
  const kind = u32(data, 8);
  const flags = u32(data, 12);
  const altOffset = u32(data, 16);
  const payloadOffset = u32(data, 20);
  const sizeField = u32(data, 24);
  const aux = u32(data, 28);
  const timestamp = u32(data, 32);
  const fileLength = u32(data, 0x168);
  const opaqueId = hex(data.subarray(0x160, 0x168));

  // A story slot points at a later payload offset: 16 bytes of nonce sit
  // between the header and the encrypted body.
  const effectiveOffset = altOffset > payloadOffset ? altOffset : payloadOffset;
  if (effectiveOffset > data.length) {
    throw Object.assign(new Error('The ASAV payload offset points past the end of the block.'),
      { code: 'GTA_ASAV_OFFSET' });
  }
  const kindInfo = KINDS[kind] || { id: 'unknown', label: `Unknown block (${kind})`, note: '' };

  return {
    version,
    kind,
    kindId: kindInfo.id,
    kindLabel: kindInfo.label,
    kindNote: kindInfo.note,
    flags,
    altOffset,
    payloadOffset,
    effectiveOffset,
    sizeField,
    aux,
    timestamp,
    timestampIso: timestamp > 946684800 && timestamp < 4102444800
      ? new Date(timestamp * 1000).toISOString()
      : null,
    fileLength,
    opaqueId,
    name: readUtf16(data, 0x28, 0x100),
    asciiName: readAscii(data, 0x128, 0x38),
    payload: data.subarray(effectiveOffset)
  };
}

/**
 * Replace the payload of an ASAV block without touching a single other byte.
 * The replacement must have exactly the same length as the original payload
 * so every size field in the container stays correct.
 */
export function replacePayload(original, newPayload) {
  const header = parseAsav(original);
  if (newPayload.length !== header.payload.length) {
    throw Object.assign(new Error(
      `The replacement payload is ${newPayload.length} bytes but the block expects ` +
      `${header.payload.length}. The editor keeps blocks byte aligned.`),
      { code: 'GTA_ASAV_LENGTH' });
  }
  const out = new Uint8Array(original);
  out.set(newPayload, header.effectiveOffset);
  return out;
}

/**
 * Build a fresh minimal ASAV block (used by tests and by .viss import paths
 * that need a synthetic settings block). Keeps the field layout stable.
 */
export function buildAsav({ kind = 2, name = 'settings', payload, timestamp = 0 }) {
  const total = HEADER_SIZE + payload.length;
  const out = new Uint8Array(total);
  setU32(out, 0, MAGIC);
  setU32(out, 4, 1);            // version
  setU32(out, 8, kind);         // kind
  setU32(out, 12, 0);           // flags
  setU32(out, 16, HEADER_SIZE); // altOffset
  setU32(out, 20, HEADER_SIZE); // payloadOffset
  setU32(out, 24, total);       // sizeField
  setU32(out, 28, 0);           // aux
  setU32(out, 32, timestamp);   // unix seconds
  for (let i = 0; i < name.length; i++) {
    out[0x28 + i * 2] = name.charCodeAt(i) & 0xff;
    out[0x28 + i * 2 + 1] = name.charCodeAt(i) >> 8;
  }
  for (let i = 0; i < name.length && i < 0x37; i++) {
    out[0x128 + i] = name.charCodeAt(i) & 0x7f;
  }
  setU32(out, 0x168, total); // fileLength
  out.set(payload, HEADER_SIZE);
  return out;
}
