// SPDX-License-Identifier: Apache-2.0
// Structure study of the decoded reference versus the raw container, used to
// pin the grammar of the story decoder.
//
//   node tools/fit-codec.mjs
import fs from 'node:fs';

const RAW = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0000~f3a9b4e1a0576c96/v1/0';
const REF = 'D:/ps5_decoded_save/SARC0000';

const raw = fs.readFileSync(RAW);
const dec = fs.readFileSync(REF);
const text = dec.toString('latin1');

const jsonStart = text.indexOf('{"CodeSaveBlocks"');
let end = dec.length;
while (end > 0 && dec[end - 1] === 0) end--;
console.log('raw', raw.length, 'decoded', dec.length, 'meaningful', end);
console.log('json starts at', jsonStart, 'json length', end - jsonStart);
console.log('payload bytes from 0x180:', raw.length - 0x180);
console.log('ratio chars per payload byte:', ((end - jsonStart) / (raw.length - 0x180)).toFixed(3));

console.log('decoded header hex:', Buffer.from(dec.subarray(0, 96)).toString('hex'));
console.log('raw header hex   :', Buffer.from(raw.subarray(0, 96)).toString('hex'));
console.log('raw part1        :', fs.readFileSync(RAW.replace(/\/0$/, '/1')).toString('latin1').replace(/\0+$/, ''));
console.log('manifest         :', fs.readFileSync(RAW.replace(/\/0$/, '/manifest')).toString('latin1').replace(/\0/g, '|'));
console.log('decoded head text:', JSON.stringify(text.slice(0, 260)));
console.log('decoded tail text:', JSON.stringify(text.slice(end - 120, end)));

// Keys of the decoded JSON, as little-endian dwords, searched inside the raw
// payload: if the payload stores hashed keys directly, the decoded text is a
// rendering of the binary tree rather than an independent compression.
const keys = ['7a47cb05', '029bbf82', '2d2c7d8c', '2e4a1cda', 'bf2c8a79',
  '9e96c714', 'fc48fc80', '3a1b32bb', '30712217', '6ac593ca'];
function countLE(hay, hexKey) {
  const needle = Buffer.from([
    parseInt(hexKey.slice(6, 8), 16), parseInt(hexKey.slice(4, 6), 16),
    parseInt(hexKey.slice(2, 4), 16), parseInt(hexKey.slice(0, 2), 16)]);
  let n = 0;
  for (let i = 0; i + 4 <= hay.length; i++) {
    let ok = true;
    for (let j = 0; j < 4; j++) if (hay[i + j] !== needle[j]) { ok = false; break; }
    if (ok) n++;
  }
  return n;
}
const payload = raw.subarray(0x180);
for (const k of keys) console.log('$0x' + k + ' hits in payload:', countLE(payload, k));

// The decoded index records: hash, then four little-endian counters.
console.log('--- decoded index records ---');
for (let i = 0, o = 16; i < 8 && o < jsonStart; i++) {
  const hash = dec.readUInt32LE(o).toString(16).padStart(8, '0');
  const f = [1, 2, 3, 4].map(j => dec.readUInt32LE(o + 4 * j));
  console.log(i, 'at', o, '$0x' + hash, f.join(' '));
  o += 4 * 5;
}
