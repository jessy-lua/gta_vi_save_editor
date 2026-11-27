import fs from 'node:fs';
const dll = fs.readFileSync('D:/Games/game_scarlett/_cache/images/victory-image-b99f876b74d4a77f.dll');
const candidates = [
  'aea10472ccc7c03e451096fab5c7ef48ab43643bdcc06d44261b0ff692bb13a',
  'aaea10472ccc7c03e451096fab5c7ef48ab43643bdcc06d44261b0ff692bb13a',
];
for (const hex of candidates) {
  for (const shift of [0, 2]) {
    const needle = Buffer.from(hex.slice(shift), 'hex');
    const at = dll.indexOf(needle);
    console.log(hex.slice(0, 8), 'shift', shift, '->', at.toString(16));
  }
}
