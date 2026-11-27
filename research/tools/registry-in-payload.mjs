import fs from 'node:fs';
const reg = fs.readFileSync('D:/bak/source/xbox/rage-tools-vi-main/handoff/names.tsv', 'utf8').split('\n').slice(1);
const hashes = new Map();
for (const line of reg) {
  const p = line.split('\t');
  if (!p[0]) continue;
  const h = parseInt(p[0].slice(2), 16);
  if (Number.isFinite(h)) hashes.set(h, p[1]);
}
console.log('registry hashes', hashes.size);
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
const payload = fs.readFileSync(base + 'SARC0014~f3ad36e1a05a7f53/v2/0').subarray(0x180);
for (const order of ['le', 'be']) {
  const seen = new Set();
  let hits = 0;
  for (let i = 0; i + 4 <= payload.length; i += 1) {
    const h = order === 'le'
      ? (payload[i] | payload[i + 1] << 8 | payload[i + 2] << 16 | payload[i + 3] << 24) >>> 0
      : (payload[i] << 24 | payload[i + 1] << 16 | payload[i + 2] << 8 | payload[i + 3]) >>> 0;
    if (hashes.has(h)) { hits++; if (seen.size < 12) seen.add(hashes.get(h)); }
  }
  console.log(order, 'hits', hits, [...seen].join(','));
}
