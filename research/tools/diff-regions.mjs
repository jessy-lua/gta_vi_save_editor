import fs from 'node:fs';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
const a = fs.readFileSync(base + 'SARC0014~f3ad36e1a05a7f53/v1/0');
const b = fs.readFileSync(base + 'SARC0015~f3ad35e1a05a7da0/v15/0');
const n = Math.min(a.length, b.length);
const step = 4096;
let firstDiff = -1;
for (let i = 0; i < n; i++) if (a[i] !== b[i]) { firstDiff = i; break; }
console.log('firstDiff', firstDiff);
for (let start = 0; start < n; start += step) {
  let d = 0;
  for (let i = start; i < Math.min(start + step, n); i++) if (a[i] !== b[i]) d++;
  if (d < step / 8) console.log('region', start.toString(16), 'diff', d + '/' + step);
}
