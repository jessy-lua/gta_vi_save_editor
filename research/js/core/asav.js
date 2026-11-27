// SPDX-License-Identifier: Apache-2.0
// The "ASAV" block container used by the Xbox connected storage save layout.
//
// Every "Save Game Data" block starts with a 368 byte ASAV header. The header
// carries the payload offset, the block length, a timestamp, the block name in
// two encodings and an opaque 8 byte blob identifier. The opaque identifier
// is not a checksum: no CRC, xxHash, FNV, Murmur, MD5 or SHA variant over the
// payload reproduces it, so the editor treats it as an opaque value and never
// rewrites it.
(function (GTA) {
  'use strict';

  const HEADER_SIZE = 0x170; // 368
  const MAGIC = 0x56415341; // 'ASAV' little endian

  // Block kinds observed in real GTA VI connected storage containers.
  const KINDS = {
    1: { id: 'story', label: 'Story slot', note: 'Encrypted at rest.' },
    2: { id: 'settings', label: 'Settings profile', note: 'Plain JSON payload.' },
    3: { id: 'profile', label: 'Player profile', note: 'Binary property table.' }
  };

  function readUtf16Name(data, at, max) {
    let out = '';
    for (let i = at; i < at + max; i += 2) {
      const code = data[i] | (data[i + 1] << 8);
      if (!code) break;
      out += String.fromCharCode(code);
    }
    return out;
  }

  function readAsciiName(data, at, max) {
    let out = '';
    for (let i = at; i < at + max; i++) {
      const code = data[i];
      if (!code) break;
      out += String.fromCharCode(code);
    }
    return out;
  }

  function parseAsav(data) {
    if (!data || data.length < HEADER_SIZE) {
      const error = new Error('The block is too small to be an ASAV container.');
      error.code = 'GTA_ASAV_TRUNCATED';
      throw error;
    }
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (view.getUint32(0, true) !== MAGIC) {
      const error = new Error('The block does not start with the ASAV signature.');
      error.code = 'GTA_ASAV_MAGIC';
      throw error;
    }
    const version = view.getUint32(4, true);
    const kind = view.getUint32(8, true);
    const flags = view.getUint32(12, true);
    const altOffset = view.getUint32(16, true);
    const payloadOffset = view.getUint32(20, true);
    const sizeField = view.getUint32(24, true);
    const aux = view.getUint32(28, true);
    const timestamp = view.getUint32(32, true);
    const fileLength = view.getUint32(0x168, true);
    const opaqueId = GTA.bytes.hex(data.subarray(0x160, 0x168));

    // A story slot points at a later payload offset: 16 bytes of nonce sit
    // between the header and the encrypted body.
    const effectiveOffset = altOffset > payloadOffset ? altOffset : payloadOffset;
    if (effectiveOffset > data.length) {
      const error = new Error('The ASAV payload offset points past the end of the block.');
      error.code = 'GTA_ASAV_OFFSET';
      throw error;
    }
    const payload = data.subarray(effectiveOffset);
    const kindInfo = KINDS[kind] || { id: 'unknown', label: 'Unknown block (' + kind + ')', note: '' };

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
      timestampIso: timestamp > 946684800 && timestamp < 4102444800 ? new Date(timestamp * 1000).toISOString() : null,
      fileLength,
      opaqueId,
      name: readUtf16Name(data, 0x28, 0x100),
      asciiName: readAsciiName(data, 0x128, 0x38),
      payload
    };
  }

  /**
   * Replace the payload of an ASAV block without touching a single other byte.
   * The replacement must have exactly the same length as the original payload
   * so that every size field in the container stays correct.
   */
  function replacePayload(original, newPayload) {
    const header = parseAsav(original);
    if (newPayload.length !== header.payload.length) {
      const error = new Error(
        'The replacement payload is ' + newPayload.length + ' bytes but the block expects ' +
        header.payload.length + '. The editor keeps blocks byte aligned.'
      );
      error.code = 'GTA_ASAV_LENGTH';
      throw error;
    }
    const out = new Uint8Array(original.length);
    out.set(original);
    out.set(newPayload, header.effectiveOffset);
    return out;
  }

  GTA.asav = { HEADER_SIZE, KINDS, parseAsav, replacePayload };
})(window.GTA);
