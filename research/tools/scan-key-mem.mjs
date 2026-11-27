import fs from 'node:fs';
import path from 'node:path';
const dir = 'work/mem';
const keys = [
  'aaea10472ccc7c03e451096fab5c7ef48ab43643bdcc06d44261b0ff692bb13a',
  'aea10472ccc7c03e451096fab5c7ef48ab43643bdcc06d44261b0ff692bb13a',
].map(h => Buffer.from(h, 'hex'));
for (const f of fs.readdirSync(dir)) {
  const b = fs.readFileSync(path.join(dir, f));
  for (const k of keys) {
    const at = b.indexOf(k);
    if (at >= 0) console.log(f, at, k.length, k.subarray(0, 8).toString('hex'));
  }
}
