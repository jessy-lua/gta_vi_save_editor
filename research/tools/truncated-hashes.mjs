import fs from 'node:fs';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
const payload = fs.readFileSync(base + 'SARC0000~f3a9b4e1a0576c96/v1/0').subarray(0x180);
const text = fs.readFileSync('D:/ps5_decoded_save/SARC0000', 'latin1');
const hashes = [...new Set([...text.matchAll(/\$0x([0-9a-f]{8})/g)].map(m => parseInt(m[1], 16)))];
function count24(v) {
  const n = Buffer.alloc(3);
  n[0] = v & 0xff; n[1] = (v >> 8) & 0xff; n[2] = (v >> 16) & 0xff;
  let c = 0;
  for (let i = 0; i + 3 <= payload.length; i++) if (payload[i] === n[0] && payload[i + 1] === n[1] && payload[i + 2] === n[2]) c++;
  return c;
}
let total = 0;
for (const h of hashes.slice(0, 40)) total += count24(h & 0xffffff);
const rnd = [];
for (let i = 0; i < 40; i++) rnd.push(count24((Math.random() * 0x1000000) | 0));
console.log('sample hashes', hashes.length, 'low24 total hits', total, 'random total', rnd.reduce((a, b) => a + b, 0));
console.log('hash hits', hashes.slice(0, 20).map(h => count24(h & 0xffffff)).join(','));
