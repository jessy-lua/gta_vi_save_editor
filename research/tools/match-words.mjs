import fs from 'node:fs';
const words = fs.readFileSync('work/decoded-words.txt', 'utf8').trim().split(/\s+/);
const set = new Map();
for (const w of words) set.set(w, (set.get(w) || 0) + 1);
const text = fs.readFileSync('D:/ps5_decoded_save/SARC0000', 'latin1');
const hashes = new Set([...text.matchAll(/\$0x([0-9a-f]{8})/g)].map(m => m[1]));
let hit = 0;
const samples = [];
for (const h of hashes) if (set.has(h)) { hit++; if (samples.length < 10) samples.push(h); }
console.log('decoded words', words.length, 'distinct', set.size, 'reference hashes', hashes.size, 'matches', hit, samples.join(','));
