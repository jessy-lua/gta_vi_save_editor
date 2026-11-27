import fs from 'node:fs';
import path from 'node:path';
const dir = 'work/mem';
const needles = ['2696', '19988'];
for (const f of fs.readdirSync(dir)) {
  const b = fs.readFileSync(path.join(dir, f));
  for (const n of needles) {
    const pat = Buffer.from(n);
    let at = 0, c = 0;
    while ((at = b.indexOf(pat, at)) >= 0 && c < 4) {
      const s = Math.max(0, at - 24);
      const ctx = b.subarray(s, at + n.length + 24).toString('latin1').replace(/[^\x20-\x7e]/g, '.');
      console.log(f, n, at, ctx);
      at++; c++;
    }
  }
}
