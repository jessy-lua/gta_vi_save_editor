// SPDX-License-Identifier: Apache-2.0
// Check the story slot decoder against a real save.
//
//   node tools/probe-story-decrypt.mjs [path-to-story-save]
//
// The story slot body is decoded one sixteen byte chunk at a time. Each chunk is
// reversed and every byte is expanded through a byte to symbol table into six
// three bit symbols. The game writes those symbols into its node arrays, which is
// why the decoded arrays hold nothing but values below eight. This probe loads the
// symbol table out of the game image, expands the payload of a story save and
// prints how the symbol stream compares with the byte stream.
import fs from 'node:fs';

const IMAGE = 'D:/Games/game_scarlett/_cache/images/victory-image-b99f876b74d4a77f.dll';
const SAVE = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001'
  + '/-00000000-0000-0000-0000-00007952987a/SARC0015~f3ad35e1a05a7da0/v3/0';

// Symbol table of sub_14560A710, two rows of 768 bytes.
const TABLE_RVA = 0x5fbb980;

function readSections(buf) {
  const pe = buf.readUInt32LE(0x3c);
  const count = buf.readUInt16LE(pe + 6);
  const optSize = buf.readUInt16LE(pe + 20);
  const secOff = pe + 24 + optSize;
  const sections = [];
  for (let i = 0; i < count; i++) {
    const o = secOff + i * 40;
    sections.push({
      name: buf.toString('latin1', o, o + 8).replace(/\0+$/, ''),
      vsize: buf.readUInt32LE(o + 8),
      rva: buf.readUInt32LE(o + 12),
      rawSize: buf.readUInt32LE(o + 16),
      rawPtr: buf.readUInt32LE(o + 20)
    });
  }
  return sections;
}

function sectionAt(buf, sections, rva, length) {
  for (const s of sections) {
    const size = Math.max(s.vsize, s.rawSize);
    if (rva >= s.rva && rva + length <= s.rva + size) {
      const off = s.rawPtr + (rva - s.rva);
      if (off + length <= buf.length) return buf.subarray(off, off + length);
    }
  }
  return null;
}

function stats(view) {
  let zeros = 0;
  let small = 0;
  let printable = 0;
  let sum = 0;
  for (const byte of view) {
    if (byte === 0) zeros++;
    if (byte < 8) small++;
    if (byte >= 0x20 && byte < 0x7f) printable++;
    sum += byte;
  }
  const n = view.length || 1;
  return {
    length: view.length,
    zeros: zeros / n,
    underEight: small / n,
    printable: printable / n,
    mean: sum / n
  };
}

// One sixteen byte chunk at a time, reversed, then six symbols per byte: the low
// three bits and the next three bits of three consecutive table entries.
function expand(table, payload) {
  const out = [];
  for (let start = 0; start < payload.length; start += 16) {
    const size = Math.min(16, payload.length - start);
    for (let i = 0; i < size; i++) {
      const byte = payload[start + size - 1 - i];
      for (let k = 0; k < 3; k++) {
        out.push(table[3 * byte + k] & 7);
        out.push(table[3 * byte + k] >> 3);
      }
    }
  }
  return Uint8Array.from(out);
}

const image = fs.readFileSync(IMAGE);
const sections = readSections(image);
const table = sectionAt(image, sections, TABLE_RVA, 1536);
if (!table) {
  console.log('symbol table not found at rva 0x' + TABLE_RVA.toString(16));
  process.exit(1);
}

let max = 0;
for (const byte of table) if (byte > max) max = byte;
console.log('symbol table at rva 0x' + TABLE_RVA.toString(16) + ', ' + table.length
  + ' bytes, max entry ' + max);
console.log('every symbol fits in three bits: ' + (max < 64));

const file = fs.readFileSync(process.argv[2] || SAVE);
const payloadAt = file[20] | (file[21] << 8);
const payload = file.subarray(payloadAt);
console.log('\npayload at 0x' + payloadAt.toString(16) + ', ' + payload.length
  + ' bytes, multiple of 16: ' + (payload.length % 16 === 0));
console.log('first bytes  : ' + Buffer.from(payload.subarray(0, 12)).toString('hex'));

const symbols = expand(table, payload);
const rows = [['payload', stats(payload)], ['symbols', stats(symbols)]];
console.log('');
console.log('stream        length    zeros  below 8  printable    mean');
for (const row of rows) {
  const s = row[1];
  console.log(row[0].padEnd(11) + String(s.length).padStart(7)
    + '  ' + s.zeros.toFixed(4) + '   ' + s.underEight.toFixed(4)
    + '     ' + s.printable.toFixed(4) + '   ' + s.mean.toFixed(1));
}
console.log('\nsymbols per input byte: ' + (symbols.length / payload.length).toFixed(1));
