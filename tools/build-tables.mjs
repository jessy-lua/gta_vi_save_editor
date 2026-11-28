// One-time build tool: extract the codec's static tables from the supported
// title image and write src/core/data/codec-tables.bin.
//
// The committed blob makes the app run without the game executable. This
// tool exists to regenerate or update the blob when a new image build is
// supported. Run with: node tools/build-tables.mjs [path-to-exe]

import fs from 'node:fs';
import path from 'node:path';
import { openImage, extractBodyTables, extractTrailerSources } from '../src/core/image.js';

const IMAGE = process.argv[2] || 'D:/Games/game_scarlett/game_scarlett_master.exe';
const OUT = path.resolve('src/core/data/codec-tables.bin');

// Static memory spans the arithmetic model reads while it runs: the three
// rip-relative references inside the allowlisted procedures plus one
// hardcoded parameter passed to the final procedure. Each window extends to
// the next known .rdata boundary so any read width stays covered.
const STATIC_SPANS = [
  [0x5f44c48, 0x5f459b0], // rip-relative read, bounded by the byte table
  [0x5fbea10, 0x5fbf020], // parameter table + word-encoder rows, bounded by the digit table
  [0x67e2038, 0x67e2438]  // rip-relative read, generous window
];

// Mapping/nibble table windows: adjacent .rdata regions.
const MAP_START = 0x5fb4e80;
const NIBBLE_START = 0x5fbddd0;
const NIBBLE_TABLE_START = 0x5fbf020;
const NIBBLE_TABLE_SIZE = 0x800;

// Section ids of the container format (see src/core/tables.js).
const SECTION = {
  ROUND_WORDS: 1,     // 60 u32 LE
  INPUT_MAPS: 2,      // 16 × 256 bytes
  MIX_TABLES: 3,      // 16 × 256 u32 LE
  OUTPUT_MAPS: 4,     // 16 × 256 bytes
  COUNTER: 5,         // 16 bytes
  BYTE_TABLE: 6,      // unmasked byte lookup table
  WORD_TABLE: 7,      // uncompressed, unmasked word lookup table (u16 LE)
  MAP_BYTES: 8,       // op mapping bytes [MAP_START, NIBBLE_START)
  NIBBLE_BYTES: 9,    // nibble lookup bytes [NIBBLE_START, NIBBLE_TABLE_START)
  NIBBLE_TABLE: 10,   // digest digit table
  SETUP_TAIL: 11,     // 374 bytes: setup payload + packed suffix
  STATIC_SPANS: 12    // u32 count, then per span: u32 rva, u32 len, bytes
};

function u32le(value) {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, value, true);
  return b;
}

function wordsLe(words) {
  const out = new Uint8Array(words.length * 4);
  const dv = new DataView(out.buffer);
  words.forEach((w, i) => dv.setUint32(i * 4, w, true));
  return out;
}

function flatten(byteTables) {
  const out = new Uint8Array(byteTables.length * byteTables[0].length);
  byteTables.forEach((t, i) => out.set(t, i * t.length));
  return out;
}

function mixTablesLe(tables) {
  const out = new Uint8Array(tables.length * tables[0].length * 4);
  const dv = new DataView(out.buffer);
  tables.forEach((t, i) => t.forEach((w, j) => dv.setUint32((i * t.length + j) * 4, w, true)));
  return out;
}

function spansBlob(spans) {
  const chunks = [u32le(spans.length)];
  for (const [rva, bytes] of spans) {
    chunks.push(u32le(rva), u32le(bytes.length), bytes);
  }
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

const image = openImage(fs.readFileSync(IMAGE));
const { binary, pe } = image;
const read = (rva, n) => binary.subarray(pe.offset(rva, n), pe.offset(rva, n) + n);
const body = extractBodyTables(image);
const trailer = extractTrailerSources(image);

// Unmask the byte table (single XOR byte over the whole region).
const byteTable = trailer.byteTable.slice();
let byteMask = 0;
for (const b of byteTable) byteMask ^= b;
for (let i = 0; i < byteTable.length; i++) byteTable[i] ^= byteMask;

// Unpack and unmask the word table (LZMA-alone blob, per-u16 XOR mask).
const header = new Uint8Array(13);
header.set(trailer.wordTablePacked.subarray(0, 5));
new DataView(header.buffer).setUint32(5, 0x90000, true);
const { decompress } = await import('lzma');
const wordTable = new Uint8Array(decompress(
  Buffer.concat([Buffer.from(header), Buffer.from(trailer.wordTablePacked.subarray(5))])));
if (wordTable.length !== 0x90000) throw new Error('Unexpected word table length.');
let wordMask = 0;
for (let i = 0; i < wordTable.length; i += 2) wordMask ^= wordTable[i] | (wordTable[i + 1] << 8);
for (let i = 0; i < wordTable.length; i += 2) {
  const v = ((wordTable[i] | (wordTable[i + 1] << 8)) ^ wordMask) & 0xffff;
  wordTable[i] = v & 0xff;
  wordTable[i + 1] = v >> 8;
}

const sections = [
  [SECTION.ROUND_WORDS, wordsLe(body.roundWords)],
  [SECTION.INPUT_MAPS, flatten(body.inputMaps)],
  [SECTION.MIX_TABLES, mixTablesLe(body.mixTables)],
  [SECTION.OUTPUT_MAPS, flatten(body.outputMaps)],
  [SECTION.COUNTER, body.counter],
  [SECTION.BYTE_TABLE, byteTable],
  [SECTION.WORD_TABLE, wordTable],
  [SECTION.MAP_BYTES, read(MAP_START, NIBBLE_START - MAP_START)],
  [SECTION.NIBBLE_BYTES, read(NIBBLE_START, NIBBLE_TABLE_START - NIBBLE_START)],
  [SECTION.NIBBLE_TABLE, read(NIBBLE_TABLE_START, NIBBLE_TABLE_SIZE)],
  [SECTION.SETUP_TAIL, read(0x66fd190 + 4, 374)],
  [SECTION.STATIC_SPANS, spansBlob(STATIC_SPANS.map(([rva, end]) => [rva, read(rva, end - rva).slice()]))]
];

const chunks = [];
const head = new Uint8Array(8);
const hdv = new DataView(head.buffer);
hdv.setUint32(0, 0x42545643, true); // 'CVTB'
hdv.setUint16(4, 1, true);          // format version
hdv.setUint16(6, sections.length, true);
chunks.push(head);
let total = 8;
for (const [id, bytes] of sections) {
  const sh = new Uint8Array(8);
  const sdv = new DataView(sh.buffer);
  sdv.setUint16(0, id, true);
  sdv.setUint16(2, 0, true); // reserved
  sdv.setUint32(4, bytes.length, true);
  chunks.push(sh, bytes);
  total += 8 + bytes.length;
}

const blob = Buffer.concat(chunks.map(c => Buffer.from(c)), total);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, blob);
console.log(`wrote ${OUT} (${blob.length} bytes)`);
