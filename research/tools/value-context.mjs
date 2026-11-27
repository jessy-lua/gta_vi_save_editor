import fs from 'node:fs';
const p = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0014~f3ad36e1a05a7f53/v1/0';
const b = fs.readFileSync(p);
for (const v of [2696, 19988]) {
  const needle = Buffer.alloc(2); needle.writeUInt16LE(v);
  console.log('===', v.toString(16));
  let at = 0;
  while ((at = b.indexOf(needle, at)) >= 0) {
    const before = b.subarray(Math.max(0, at - 8), at);
    const after = b.subarray(at + 2, at + 10);
    console.log('at', at, 'before', before.toString('hex'), 'after', after.toString('hex'));
    at++;
  }
}
