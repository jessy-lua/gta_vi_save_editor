// SPDX-License-Identifier: Apache-2.0
// Inspect the story slot cipher of the game executable.
//
//   node tools/probe-story-cipher.mjs [path-to-game-image-or-exe]
//
// The story slot of an Xbox connected storage save is encrypted by the game
// itself, not by the console. The cipher is a bespoke 16 byte block cipher
// that works on three bit symbols. Its key material lives in two blobs in
// the executable's read only data, one for each direction.
//
// This probe finds the two blobs, unpacks them and prints what the game
// derives from them. It only reads files.
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_IMAGE = 'D:/Games/game_scarlett/_cache/images/victory-image-b99f876b74d4a77f.dll';
const file = process.argv[2] || DEFAULT_IMAGE;

if (!fs.existsSync(file)) {
  console.log('game image not found: ' + file);
  console.log('pass the path to game_scarlett_master.exe or to a victory image');
  process.exit(1);
}

// ------------------------------------------------------------------ PE

function readPe(buf) {
  const e = buf.readUInt32LE(0x3C);
  const count = buf.readUInt16LE(e + 6);
  const optSize = buf.readUInt16LE(e + 20);
  const opt = e + 24;
  const sections = [];
  const secOff = opt + optSize;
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
  return {
    imageBase: buf.readUInt32LE(opt + 28),
    sizeOfImage: buf.readUInt32LE(opt + 56),
    sections
  };
}

function reader(buf, pe) {
  return function at(rva, length) {
    for (const s of pe.sections) {
      const size = Math.max(s.vsize, s.rawSize);
      if (rva >= s.rva && rva + length <= s.rva + size) {
        const off = s.rawPtr + (rva - s.rva);
        if (off + length <= buf.length) return buf.subarray(off, off + length);
      }
    }
    return null;
  };
}

// ------------------------------------------------------------------ the blobs

// The two blob type tags the game checks in the key setup.
const TAG_ENCRYPT = 0x65f27725;
const TAG_DECRYPT = 0x6280d0d3;
const BLOB_SIZE = 384;

/**
 * Find the two key blobs by their type tag. The tag is a four byte little
 * endian value, so it also occurs inside the code that compares against it.
 * The blobs are the copies that sit in the data section, not the
 * immediates inside the comparison.
 */
function findBlobs(buf) {
  const hits = [];
  for (let i = 0; i + 4 <= buf.length; i += 4) {
    const tag = buf.readUInt32LE(i);
    if (tag !== TAG_ENCRYPT && tag !== TAG_DECRYPT) continue;
    // The tag also occurs inside the comparison in the code. A real blob
    // starts with the tag and then carries the length 64.
    if (i + 12 > buf.length) continue;
    if (buf.readBigUInt64LE(i + 4) !== 64n) continue;
    hits.push({ offset: i, tag });
  }
  return hits;
}

/**
 * The game's 3 bit unpacker. Values are read least significant bit first and
 * a value that straddles a byte boundary takes its high part from the first
 * byte and its low part from the next one.
 */
function makeReader(src, start) {
  let p = start;
  let bit = 0;
  return {
    get position() { return p; },
    set position(value) { p = value; bit = 0; },
    read3() {
      if (bit === 0) {
        const value = src[p] & 7;
        bit = 3;
        return value;
      }
      let value = (src[p] >> bit) & 7;
      if (bit + 3 > 8) {
        const next = src[p + 1];
        p += 1;
        value = (value & ((1 << (8 - bit)) - 1)) | ((next & ((1 << (bit - 5)) - 1)) << (8 - bit));
        bit = bit - 5;
      } else {
        bit += 3;
        if (bit === 8) {
          p += 1;
          bit = 0;
        }
      }
      return value;
    }
  };
}

/**
 * Unpack a key blob the way the game does. The result is the cipher
 * context: the length, four rows of 66 symbols, the eight sub contexts of
 * 18 symbols each and the two copy blocks.
 */
function unpackBlob(blob) {
  const src = blob.subarray(4);
  const reader = makeReader(src, 8);
  const out = {
    length: Number(src.readBigUInt64LE(0)),
    rows: [],
    subContexts: [],
    copied: null,
    copied32: null,
    flag: 0
  };
  for (let row = 0; row < 4; row++) {
    const values = [];
    reader.position = reader.position; // each row starts on a byte boundary
    for (let i = 0; i < 66; i++) values.push(reader.read3());
    out.rows.push(values);
    reader.position = reader.position + 1; // the game skips the rest of the byte
  }
  const afterRows = reader.position;
  out.copied8 = Buffer.from(src.subarray(afterRows, afterRows + 8));
  for (let c = 0; c < 8; c++) {
    const values = [];
    reader.position = reader.position;
    for (let i = 0; i < 18; i++) values.push(reader.read3());
    out.subContexts.push(values);
    reader.position = reader.position + 1;
  }
  const tail = reader.position + 1;
  out.flag = src[tail - 1] === 1 ? 1 : 0;
  out.copied = Buffer.from(src.subarray(tail, tail + 64));
  out.copied32 = Buffer.from(src.subarray(tail + 8, tail + 40));
  return out;
}

// ------------------------------------------------------------------ report

const buf = fs.readFileSync(file);
const pe = readPe(buf);
const at = reader(buf, pe);

console.log('file  : ' + file);
console.log('image : base 0x' + pe.imageBase.toString(16) + ', size 0x' + pe.sizeOfImage.toString(16));

const hits = findBlobs(buf);
for (const hit of hits) {
  const tag = hit.tag === TAG_ENCRYPT ? 'encrypt' : 'decrypt';
  console.log('\n== blob "' + tag + '" tag 0x' + hit.tag.toString(16) + ' at file offset 0x' + hit.offset.toString(16));
  const blob = buf.subarray(hit.offset, hit.offset + BLOB_SIZE);
  const info = unpackBlob(blob);
  console.log('   length field   : ' + info.length);
  console.log('   flag byte      : ' + info.flag);
  console.log('   row symbols    : ' + info.rows.map(r => r.join('')).join(' '));
  console.log('   sub contexts   :');
  info.subContexts.forEach((c, i) => console.log('     [' + i + '] ' + c.join('')));
  console.log('   copied 64      : ' + info.copied.toString('hex'));
  console.log('   copied 32      : ' + info.copied32.toString('hex'));
}

console.log('\nThe cipher is a bespoke 16 byte block cipher over three bit symbols.');
console.log('The key words are derived at run time from these symbols, a salt');
console.log('table and a byte table the game builds during start up, so they');
console.log('cannot be read out of the file alone.');
