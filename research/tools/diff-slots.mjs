import fs from 'node:fs';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
const files = {
  a: base + 'SARC0014~f3ad36e1a05a7f53/v1/0',
  b: base + 'SARC0015~f3ad35e1a05a7da0/v15/0',
  c: base + 'SARC0000~f3a9b4e1a0576c96/v1/0',
  d: base + 'SARC0001~f3a9b5e1a0576e49/v3/0',
};
const A = fs.readFileSync(files.a);
console.log('A', A.length);
for (const [name, p] of Object.entries(files)) {
  if (name === 'a') continue;
  const B = fs.readFileSync(p);
  const n = Math.min(A.length, B.length);
  let diff = 0;
  const first = [];
  for (let i = 0; i < n; i++) if (A[i] !== B[i]) { diff++; if (first.length < 20) first.push(i); }
  console.log(name, B.length, 'prefix diff', diff + '/' + n, 'first', first.join(','));
}
// Look for the two value pairs in both files in all common encodings.
for (const [name, p] of Object.entries(files)) {
  const B = fs.readFileSync(p);
  for (const n of [2696, 19988, 19958, 2726]) {
    const u16 = Buffer.alloc(2); u16.writeUInt16LE(n);
    const u32 = Buffer.alloc(4); u32.writeUInt32LE(n);
    const f32 = Buffer.alloc(4); f32.writeFloatLE(n);
    const text = Buffer.from(String(n));
    const hits = [u16, u32, f32, text].map(pat => B.indexOf(pat));
    if (hits.some(h => h >= 0)) console.log(name, n, 'u16/u32/f32/text', hits.join(','));
  }
}
