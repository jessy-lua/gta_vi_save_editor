// SPDX-License-Identifier: Apache-2.0
// Checks whether the story payload is a known compression and how the decoded
// reference relates to it.
//
//   node tools/probe-story-decode.mjs
import fs from 'node:fs';
import zlib from 'node:zlib';

const RAW = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0000~f3a9b4e1a0576c96/v1/0';
const REF = 'D:/ps5_decoded_save/SARC0000';

const raw = fs.readFileSync(RAW);
const dec = fs.readFileSync(REF);
const ref = Buffer.from(dec.toString('latin1').replace(/\0+$/, ''), 'latin1');
console.log('raw', raw.length, 'decoded', dec.length, 'trimmed', ref.length);
console.log('json starts at', ref.toString('latin1').indexOf('{"Code'));

const fns = { inflateRaw: zlib.inflateRawSync, inflate: zlib.inflateSync, brotli: zlib.brotliDecompressSync };
if (zlib.zstdDecompressSync) fns.zstd = zlib.zstdDecompressSync;
for (const [name, fn] of Object.entries(fns)) {
  let ok = 0;
  const samples = [];
  for (let start = 0; start <= 0x200; start++) {
    try {
      const out = Buffer.from(fn(raw.subarray(start)));
      ok++;
      if (samples.length < 3) samples.push([start, out.length, out.toString('latin1').slice(0, 40)]);
    } catch (e) { /* the next offset may work */ }
  }
  console.log(name, 'offsets that decoded:', ok, JSON.stringify(samples).slice(0, 300));
}

// Values that the decoded reference shows near its head, looked for inside the
// raw payload in the usual little-endian forms. A hit means the payload keeps
// the values plainly and the decoded text is a rendering of that layout.
const payload = raw.subarray(0x180);
function findBytes(hay, needle) {
  for (let i = 0; i + needle.length <= hay.length; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) { ok = false; break; }
    if (ok) return i;
  }
  return -1;
}

const numbers = [930.047974, 15, 3983373069, 2659523253, 819587098, 2726464854];
for (const value of numbers) {
  const f32 = Buffer.alloc(4);
  f32.writeFloatLE(value, 0);
  const f64 = Buffer.alloc(8);
  f64.writeDoubleLE(value, 0);
  const i32 = Buffer.alloc(4);
  i32.writeUInt32LE(value >>> 0, 0);
  const digits = Buffer.from(String(value), 'latin1');
  console.log(value,
    'f32', findBytes(payload, f32),
    'f64', findBytes(payload, f64),
    'i32', findBytes(payload, i32),
    'text', findBytes(payload, digits));
}
