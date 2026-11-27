import fs from 'node:fs';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/';
const a = fs.readFileSync(base + '00000000-0000-0000-0000-00007952987a - Copy/SARC0014~f3ad36e1a05a7f53/v1/0');
const b = fs.readFileSync(base + '00000000-0000-0000-0000-00007952987a/SARC0014~f3ad36e1a05a7f53/v2/0');
const n = Math.min(a.length, b.length) - 0x180;
const x = Buffer.alloc(n);
for (let i = 0; i < n; i++) x[i] = a[i + 0x180] ^ b[i + 0x180];
let zero = 0, longest = 0, cur = 0;
for (const v of x) { if (v === 0) { zero++; cur++; longest = Math.max(longest, cur); } else cur = 0; }
console.log('xor zero bytes', zero + '/' + n, 'longest zero run', longest);
console.log('head', x.subarray(0, 64).toString('hex'));
for (const period of [4, 8, 16, 32, 64]) {
  let same = 0;
  for (let i = period; i < n; i++) if (x[i] === x[i - period]) same++;
  console.log('period', period, 'match', (same / (n - period)).toFixed(3));
}
