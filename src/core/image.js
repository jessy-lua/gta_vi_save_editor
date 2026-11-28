// Read the codec's tables out of the supported Xbox title image.
//
// The image is used strictly as data — its code is never executed. The
// SHA-256 fingerprint pins the one supported build, so every table offset
// below is stable. Extraction happens in the user's browser/desktop once and
// the result is cached (see platform/image-cache.js); nothing proprietary is
// stored in this repository.

import { sha256Hex, u32, u16 } from './bytes.js';

// The exact title image this codec understands.
export const IMAGE_SHA256 = 'e95020b2fa4a721db3df59fdecf75621730ac559d8835252f6c3b658d5a08993';
const IMAGE_LIMIT = 256 * 1024 * 1024;
const PE_BASE = 0x140000000;

// Body (protection) table locations, after the descriptor lookup below.
const DESCRIPTOR_TABLE_RVA = 0x66e5900;
const DESCRIPTOR_MARKER = 0x57aa38aa;
const INPUT_MAPS_RVA = 0x60c0be0;
const MIX_TABLES_RVA = 0x60c1be0;
const COUNTER_RVA = 0x62fda90;

export function openImage(data) {
  const binary = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (binary.length > IMAGE_LIMIT) {
    throw new Error('That file is too large to be a title image.');
  }
  if (binary.length < 0x200 || u16(binary, 0) !== 0x5a4d) {
    throw new Error('This is not a Windows image (missing MZ header).');
  }
  const digest = sha256Hex(binary);
  if (digest !== IMAGE_SHA256) {
    throw new Error('Unsupported title image fingerprint. Select the exact game image this editor supports.');
  }
  const nt = u32(binary, 60);
  const optional = nt + 24;
  const sectionCount = u16(binary, nt + 6);
  const firstSection = optional + u16(binary, nt + 20);
  const sections = [];
  for (let i = 0; i < sectionCount; i++) {
    const at = firstSection + i * 40;
    sections.push({
      base: u32(binary, at + 12),
      size: u32(binary, at + 16),
      raw: u32(binary, at + 20)
    });
  }
  function offset(rva, size = 1) {
    const s = sections.find(x => rva >= x.base && rva + size <= x.base + x.size);
    if (!s) throw new Error('Codec data range outside the title image.');
    return s.raw + rva - s.base;
  }
  // The exception directory (RUNTIME_FUNCTION table) delimits procedures.
  const table = offset(u32(binary, optional + 112 + 3 * 8));
  const end = table + u32(binary, optional + 116 + 3 * 8);
  function procedure(rva) {
    for (let p = table; p < end; p += 12) {
      if (u32(binary, p) === rva) {
        const length = u32(binary, p + 4) - rva;
        const start = offset(rva, length);
        return binary.subarray(start, start + length);
      }
    }
    throw new Error('Codec procedure is missing.');
  }
  return { binary, pe: { offset, procedure }, sha256: digest };
}

/**
 * Extract every table the story body protection needs:
 * inputMaps/mixTables/outputMaps (16 each), roundWords, counter.
 */
export function extractBodyTables(image) {
  const { binary, pe } = image;
  const read = (rva, n) => binary.subarray(pe.offset(rva, n), pe.offset(rva, n) + n);
  // One 24-byte descriptor record in the match table points at the body
  // descriptor; its shape pins the exact table set.
  const matches = [];
  for (let i = 0; i < 24; i++) {
    const r = read(DESCRIPTOR_TABLE_RVA + i * 24, 24);
    const dv = new DataView(r.buffer, r.byteOffset, r.byteLength);
    if (dv.getBigUint64(0, true) === (0xc3n << 32n | 3n << 24n)) {
      matches.push({ rva: Number(dv.getBigUint64(8, true) - BigInt(PE_BASE)), size: Number(dv.getBigUint64(16, true)) });
    }
  }
  if (matches.length !== 1 || matches[0].size !== 4340) {
    throw new Error('Unsupported body descriptor.');
  }
  const d = read(matches[0].rva, 4340);
  if (u32(d, 0) !== DESCRIPTOR_MARKER) throw new Error('Body descriptor marker mismatch.');
  const word = (base) => Uint32Array.from({ length: 60 }, (_, i) => u32(d, 4 + i * 4));
  const inputMaps = Array.from({ length: 16 }, (_, i) =>
    Uint8Array.from(read(INPUT_MAPS_RVA + i * 256, 256)));
  const mixTables = Array.from({ length: 16 }, (_, i) =>
    Uint32Array.from({ length: 256 }, (_, j) => u32(read(MIX_TABLES_RVA + i * 1024 + j * 4, 4), 0)));
  const outputMaps = Array.from({ length: 16 }, (_, i) =>
    Uint8Array.from(d.subarray(244 + i * 256, 244 + (i + 1) * 256)));
  const counter = read(COUNTER_RVA, 16).slice();
  return {
    inputMaps,
    mixTables,
    outputMaps,
    roundWords: word(),
    counter,
    // Everything the platform cache needs to restore without the image.
    descriptorRva: matches[0].rva
  };
}

/**
 * Extract every table the integrity trailer needs. The word table is LZMA
 * packed in the image; the generator decompresses and unmasks it (see
 * trailer/generator.js loadTrailerTables).
 */
export function extractTrailerSources(image) {
  const { binary, pe } = image;
  const read = (rva, n) => binary.subarray(pe.offset(rva, n), pe.offset(rva, n) + n);
  return {
    byteTable: read(0x5f459b0, 0x20000).slice(),
    wordTablePacked: read(0x5f659b0, 0x4f4c5).slice(),
    mapBytes: read(0x5fb4e80, 0x8000).slice(),
    nibbleBytes: read(0x5fbddd0, 0x250).slice(),
    nibbleTable: read(0x5fbf020, 0x800).slice(),
    setup: read(0x66fd190, 378).slice()
  };
}
