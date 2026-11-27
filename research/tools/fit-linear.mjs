import fs from 'node:fs';
import { decode } from './trace-check.mjs';
const raw = fs.readFileSync('D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0000~f3a9b4e1a0576c96/v1/0');
const ref = fs.readFileSync('D:/ps5_decoded_save/SARC0000', 'latin1');
const text = ref.slice(ref.indexOf('{"CodeSaveBlocks"'));
const sym = Buffer.from(decode(raw).stream, 'hex');
const alpha = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~';
const out = [];
for (const k of [1, 2, 3, 4]) {
  const groups = [];
  const n = Math.min(3000, Math.floor(sym.length / k), text.length);
  for (let i = 0; i < n; i++) {
    let v = 0;
    for (let j = 0; j < k; j++) v = v * 8 + sym[i * k + j];
    groups.push(v);
  }
  for (const mode of ['add32', 'alpha', 'mul', 'hex']) {
    for (let b = 0; b < 256; b++) {
      let hits = 0;
      for (let i = 0; i < n; i++) {
        const v = groups[i];
        let c;
        if (mode === 'add32') c = (v + b) & 0xff;
        else if (mode === 'alpha') c = alpha.charCodeAt((v + b) % alpha.length);
        else if (mode === 'mul') c = ((v * 7 + b) % 95) + 32;
        else c = '0123456789abcdef'.charCodeAt((v + b) % 16);
        if (c === text.charCodeAt(i)) hits++;
      }
      out.push({ k, mode, b, rate: hits / n });
    }
  }
}
out.sort((a, b) => b.rate - a.rate);
for (const o of out.slice(0, 10)) console.log(o.k, o.mode, o.b, (o.rate * 100).toFixed(2) + '%');
