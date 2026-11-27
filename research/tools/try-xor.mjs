import fs from 'node:fs';
const key = Buffer.from('aaea10472ccc7c03e451096fab5c7ef48ab43643bdcc06d44261b0ff692bb13a', 'hex');
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
for (const file of ['SARC0015~f3ad35e1a05a7da0/v15/0', 'SARC0014~f3ad36e1a05a7f53/v1/0']) {
  const raw = fs.readFileSync(base + file);
  for (const start of [0, 0x180]) {
    const out = Buffer.from(raw.subarray(start, start + 512));
    for (let i = 0; i < out.length; i++) out[i] ^= key[i % key.length];
    const s = out.toString('latin1');
    const printable = [...s].filter(ch => ch === '\r' || ch === '\n' || ch === '\t' || (ch >= ' ' && ch <= '~')).length / s.length;
    console.log(file, 'start', start.toString(16), 'printable', printable.toFixed(2), JSON.stringify(s.slice(0, 64)));
  }
}
