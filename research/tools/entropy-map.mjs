import fs from 'node:fs';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
const files = {
  a14: base + 'SARC0014~f3ad36e1a05a7f53/v2/0',
  a15: base + 'SARC0015~f3ad35e1a05a7da0/v15/0',
  a00: base + 'SARC0000~f3a9b4e1a0576c96/v1/0',
};
function entropy(buf) {
  const c = new Uint32Array(256);
  for (const b of buf) c[b]++;
  let e = 0;
  for (const n of c) if (n) { const p = n / buf.length; e -= p * Math.log2(p); }
  return e;
}
for (const [name, p] of Object.entries(files)) {
  const b = fs.readFileSync(p);
  const payload = b.subarray(0x180);
  console.log('===', name, 'payload', payload.length);
  const step = 4096;
  let line = '';
  for (let i = 0; i + step <= 65536; i += step) line += entropy(payload.subarray(i, i + step)).toFixed(2) + ' ';
  console.log('first 64K entropy/4K:', line);
  // stride-20 repeat evidence in the first 4096 bytes
  for (const stride of [4, 8, 16, 20, 24, 28, 32]) {
    let same = 0;
    for (let i = stride; i < 4096; i++) if (payload[i] === payload[i - stride]) same++;
    console.log('  stride', stride, 'byte-repeat', (same / (4096 - stride)).toFixed(3));
  }
}
