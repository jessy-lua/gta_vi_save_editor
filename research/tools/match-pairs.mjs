import fs from 'node:fs';
const words = fs.readFileSync('work/decoded-words.txt', 'utf8').trim().split(/\s+/).map(h => parseInt(h, 16));
for (const [name, value] of [['money', 19958], ['storage', 2726], ['hash', 0x7a47cb05]]) {
  let hits = 0;
  const samples = [];
  for (let i = 0; i + 1 < words.length; i++) {
    const lo = words[i] >>> 0, hi = words[i + 1] >>> 0;
    const u64 = (BigInt(hi) << 32n) | BigInt(lo);
    if (u64 === BigInt(value)) { hits++; if (samples.length < 5) samples.push(i); }
    if ((lo & 0xffff) === value || (hi & 0xffff) === value || (lo >>> 16) === value || (hi >>> 16) === value) {
      if (samples.length < 5) samples.push('16bit@' + i);
    }
  }
  console.log(name, 'u64 hits', hits, samples.slice(0, 5).join(','));
}
