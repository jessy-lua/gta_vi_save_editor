import fs from 'node:fs';
const words = new Set(fs.readFileSync('work/decoded-words.txt', 'utf8').trim().split(/\s+/));
const text = fs.readFileSync('D:/ps5_decoded_save/SARC0000', 'latin1');
const nums = new Set();
for (const m of text.matchAll(/(?::|,|\[)\s*(-?\d+(?:\.\d+)?)/g)) {
  const n = Number(m[1]);
  if (!Number.isFinite(n)) continue;
  const i32 = new Uint32Array(new Int32Array([n | 0]).buffer)[0];
  const f32 = new Uint32Array(new Float32Array([n]).buffer)[0];
  nums.add(i32.toString(16).padStart(8, '0'));
  nums.add(f32.toString(16).padStart(8, '0'));
}
let hit = 0;
const samples = [];
for (const n of nums) if (words.has(n)) { hit++; if (samples.length < 12) samples.push(n); }
console.log('reference numeric forms', nums.size, 'matches in decoded words', hit, samples.join(','));
