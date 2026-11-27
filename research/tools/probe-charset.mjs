// SPDX-License-Identifier: Apache-2.0
// Offline test: can the decoded reference be reproduced from the raw payload
// by a simple per-byte character map? If not, the game's fold pipeline is the
// only route and this harness reports the failure quickly.
//
//   node tools/probe-charset.mjs
import fs from 'node:fs';

const DLL = 'D:/Games/game_scarlett/_cache/images/victory-image-b99f876b74d4a77f.dll';
const RAW = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0000~f3a9b4e1a0576c96/v1/0';
const REF = 'D:/ps5_decoded_save/SARC0000';
const dll = fs.readFileSync(DLL);
const raw = fs.readFileSync(RAW);
const ref = fs.readFileSync(REF);
const text = ref.toString('latin1');
const body = text.slice(text.indexOf('{"CodeSaveBlocks"'));
const payload = raw.subarray(0x180);

// The character alphabet of the image, starting at the printed run near the
// end of the file, as observed in the image's data.
const alphabet = [];
for (let at = 0x615b960; at < dll.length && alphabet.length < 256; at++) {
  const c = dll[at];
  if (c < 0x20 || c > 0x7e) break;
  alphabet.push(c);
}
console.log('alphabet : ' + JSON.stringify(Buffer.from(alphabet).toString('latin1')));
console.log('payload  : ' + payload.length + ' bytes; body ' + body.length + ' chars');

const maps = [];
for (const mask of [0x3f, 0x7f, 0xff]) {
  for (const shift of [0, 1, 2, 3, 4, 5, 6, 7]) {
    for (const stride of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const sample = [];
      for (let i = 0; i < 2000 && i < body.length; i++) {
        const b = payload[(i / stride) | 0];
        if (b === undefined) break;
        sample.push(alphabet[(b >> shift) & mask]);
      }
      let hits = 0;
      for (let i = 0; i < sample.length; i++) if (sample[i] === body.charCodeAt(i)) hits++;
      maps.push({ name: `mask${mask} shift${shift} stride${stride}`, rate: hits / sample.length });
    }
  }
}
maps.sort((a, b) => b.rate - a.rate);
for (const m of maps.slice(0, 6)) console.log(m.name, (m.rate * 100).toFixed(2) + '%');
