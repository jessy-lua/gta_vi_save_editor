import fs from 'node:fs';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
const a = fs.readFileSync(base + 'SARC0014~f3ad36e1a05a7f53/v1/0'); // pocket 2696, storage 19988
const b = fs.readFileSync(base + 'SARC0015~f3ad35e1a05a7da0/v15/0'); // pocket 19958, storage 2726
const pairs = [
  ['pocket', 2696, 19958],
  ['storage', 19988, 2726],
];
for (const [name, va, vb] of pairs) {
  const want = (va ^ vb) & 0xffff;
  const hits = [];
  for (let i = 0; i + 2 <= Math.min(a.length, b.length); i++) {
    const xa = a.readUInt16LE(i), xb = b.readUInt16LE(i);
    if (((xa ^ xb) & 0xffff) === want) hits.push(i);
  }
  console.log('===', name, 'xor', want.toString(16), 'hits', hits.length);
  for (const i of hits.slice(0, 10)) {
    const xa = a.readUInt16LE(i), xb = b.readUInt16LE(i);
    console.log(' at', i, 'A', xa.toString(16), 'B', xb.toString(16), 'keyA', (xa ^ va).toString(16), 'keyB', (xb ^ vb).toString(16),
      'ctxA', Buffer.from(a.subarray(i - 8, i + 8)).toString('hex'),
      'ctxB', Buffer.from(b.subarray(i - 8, i + 8)).toString('hex'));
  }
}
