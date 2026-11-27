// SPDX-License-Identifier: Apache-2.0
// Fits the decoded reference text against the symbol stream produced by the
// replayed game pipeline. A hit here means the remaining cascade is a simple
// character map; a miss means the full sub_1456094A0 cascade must be ported.
//
//   node tools/fit-symbols.mjs
import fs from 'node:fs';
import { decode } from './trace-check.mjs';

const RAW = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0000~f3a9b4e1a0576c96/v1/0';
const REF = 'D:/ps5_decoded_save/SARC0000';
const raw = fs.readFileSync(RAW);
const ref = fs.readFileSync(REF, 'latin1');
const text = ref.slice(ref.indexOf('{"CodeSaveBlocks"'));
const result = decode(raw);
const symbols = Buffer.from(result.stream, 'hex');
console.log('raw', raw.length, 'symbols', symbols.length, 'text', text.length);
console.log('chars per symbol', (text.length / symbols.length).toFixed(3));
console.log('symbol head', Buffer.from(symbols.subarray(0, 24)).toString('hex'));
console.log('text head  ', JSON.stringify(text.slice(0, 48)));

const alphabet = ' !"#$%&\'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~';
const candidates = [];
for (const mode of ['alphabet', 'ascii32', 'ascii48', 'ascii64']) {
  const char = s => {
    if (mode === 'alphabet') return alphabet.charCodeAt(s % alphabet.length);
    return (s + (mode === 'ascii32' ? 32 : mode === 'ascii48' ? 48 : 64)) & 0xFF;
  };
  for (let scale = 1; scale <= 8; scale++) {
    for (let skip = 0; skip < scale; skip++) {
      let hits = 0;
      const n = Math.min(2000, text.length);
      for (let i = skip; i < n; i += scale) {
        const j = Math.floor(i / scale);
        if (j < symbols.length && char(symbols[j]) === text.charCodeAt(i)) hits++;
      }
      candidates.push({ name: `${mode} scale${scale} skip${skip}`, rate: hits / n });
    }
  }
}
candidates.sort((a, b) => b.rate - a.rate);
for (const c of candidates.slice(0, 8)) console.log(c.name, (c.rate * 100).toFixed(2) + '%');
