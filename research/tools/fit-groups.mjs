import fs from 'node:fs';
import { decode } from './trace-check.mjs';
const raw = fs.readFileSync('D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0000~f3a9b4e1a0576c96/v1/0');
const ref = fs.readFileSync('D:/ps5_decoded_save/SARC0000', 'latin1');
const text = ref.slice(ref.indexOf('{"CodeSaveBlocks"'));
const sym = Buffer.from(decode(raw).stream, 'hex');
console.log('symbols', sym.length, 'text', text.length, 'ratio', (text.length / sym.length).toFixed(3));
console.log('symbol head', [...sym.subarray(0, 64)].join(''));
console.log('text head  ', JSON.stringify(text.slice(0, 64)));
const dist = {};
for (const v of sym.subarray(0, 20000)) dist[v] = (dist[v] || 0) + 1;
console.log('symbol distribution', JSON.stringify(dist));
for (const k of [1, 2, 3, 4]) {
  for (const off of [0, 1, 2, 3].filter(x => x < k)) {
    const map = new Map();
    let conflicts = 0, total = 0;
    const n = Math.min(4000, text.length, Math.floor((sym.length - off) / k));
    for (let i = 0; i < n; i++) {
      let key = '';
      for (let j = 0; j < k; j++) key += sym[off + i * k + j].toString(16).padStart(2, '0');
      const ch = text[i];
      if (map.has(key) && map.get(key) !== ch) conflicts++;
      else map.set(key, ch);
      total++;
    }
    if (conflicts / total < 0.5) console.log('k', k, 'off', off, 'conflicts', conflicts + '/' + total,
      (100 * conflicts / total).toFixed(1) + '%', 'distinct', map.size,
      'head', JSON.stringify(text.slice(0, 24)));
  }
}
