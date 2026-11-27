import fs from 'node:fs';
import path from 'node:path';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/';
const raw = fs.readFileSync(base + '00000000-0000-0000-0000-00007952987a/SARC0014~f3ad36e1a05a7f53/v2/0');
const needle = raw.subarray(0x180, 0x1c0);
for (const f of fs.readdirSync('work/mem')) {
  const b = fs.readFileSync(path.join('work/mem', f));
  const at = b.indexOf(needle);
  if (at >= 0) console.log(f, at.toString(16), 'addr', (BigInt('0x' + f.replace(/^r_/, '').slice(0, -4)) + BigInt(at)).toString(16));
}
