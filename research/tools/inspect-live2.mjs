import fs from 'node:fs';
const b = fs.readFileSync('work/live_plain.bin');
const at = 1117936;
const slice = b.subarray(at - 400, at + 1200);
let out = '';
for (let i = 0; i < slice.length; i++) {
  const c = slice[i];
  out += c === 0 ? '·' : (c >= 32 && c < 127 ? String.fromCharCode(c) : '\\x' + c.toString(16).padStart(2, '0'));
}
console.log(out);
