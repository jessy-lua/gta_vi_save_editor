import fs from 'node:fs';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/';
const oldp = base + '00000000-0000-0000-0000-00007952987a - Copy/SARC0014~f3ad36e1a05a7f53/v1/0';
const newp = base + '00000000-0000-0000-0000-00007952987a/SARC0014~f3ad36e1a05a7f53/v2/0';
const a = fs.readFileSync(oldp), b = fs.readFileSync(newp);
console.log('old', a.length, 'new', b.length);
const n = Math.min(a.length, b.length);
let diff = 0;
const runs = [];
let start = -1;
for (let i = 0; i < n; i++) {
  if (a[i] !== b[i]) {
    diff++;
    if (start < 0) start = i;
  } else if (start >= 0) {
    runs.push([start, i - 1]);
    start = -1;
  }
}
if (start >= 0) runs.push([start, n - 1]);
console.log('diff bytes', diff, 'runs', runs.length);
console.log('longest runs', runs.slice().sort((x, y) => (y[1] - y[0]) - (x[1] - x[0])).slice(0, 20)
  .map(([s, e]) => `${s.toString(16)}..${e.toString(16)} (${e - s + 1})`).join(' '));
for (const [s, e] of runs.slice(0, 40)) {
  console.log('at', s.toString(16), 'old', Buffer.from(a.subarray(Math.max(0, s - 8), e + 9)).toString('hex'),
    'new', Buffer.from(b.subarray(Math.max(0, s - 8), e + 9)).toString('hex'));
}
