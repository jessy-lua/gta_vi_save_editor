import fs from 'node:fs';
import zlib from 'node:zlib';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
const raw = fs.readFileSync(base + 'SARC0014~f3ad36e1a05a7f53/v2/0');
const hits = [];
for (let i = 0; i < Math.min(raw.length - 2, 0x2000); i++) {
  if (raw[i] !== 0x78) continue;
  const c = raw[i + 1];
  if (c !== 0x01 && c !== 0x9c && c !== 0xda && c !== 0x5e) continue;
  try {
    const out = zlib.inflateRawSync(raw.subarray(i));
    if (out.length > 100) hits.push([i, out.length, out.subarray(0, 32).toString('latin1')]);
  } catch (e) { /* keep scanning */ }
}
console.log('zlib streams', hits.length);
for (const h of hits.slice(0, 10)) console.log(h[0].toString(16), h[1], JSON.stringify(h[2]));
