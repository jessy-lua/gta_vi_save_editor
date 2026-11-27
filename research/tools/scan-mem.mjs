import fs from 'node:fs';
import path from 'node:path';
const dir = 'work/mem';
const pats = new Map();
for (const [name, n] of [['pocket', 2696], ['storage', 19988], ['oldmoney', 19958], ['oldstorage', 2726]]) {
  const b = Buffer.alloc(8); b.writeUInt32LE(n);
  const f = Buffer.alloc(4); f.writeFloatLE(n);
  pats.set(name + ' u32', b.subarray(0, 4));
  pats.set(name + ' u64', b);
  pats.set(name + ' f32', f);
}
const hits = new Map();
for (const f of fs.readdirSync(dir)) {
  const buf = fs.readFileSync(path.join(dir, f));
  const addr = BigInt('0x' + f.replace(/^r_/, '').slice(0, -4));
  for (const [name, needle] of pats) {
    let at = 0;
    while ((at = buf.indexOf(needle, at)) >= 0) {
      const key = name;
      if (!hits.has(key)) hits.set(key, []);
      if (hits.get(key).length < 12) hits.get(key).push('0x' + (addr + BigInt(at)).toString(16));
      at++;
    }
  }
}
for (const [name, list] of hits) console.log(name, list.join(' '));
