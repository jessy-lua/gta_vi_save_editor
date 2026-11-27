import fs from 'node:fs';
import crypto from 'node:crypto';
const key = Buffer.from('aaea10472ccc7c03e451096fab5c7ef48ab43643bdcc06d44261b0ff692bb13a', 'hex');
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
const raw = fs.readFileSync(base + 'SARC0015~f3ad35e1a05a7da0/v15/0');
const data = raw.subarray(0x180, 0x380);
const ivs = [Buffer.alloc(16), raw.subarray(0x180, 0x190), Buffer.from('7952987a')];
for (const algo of ['aes-256-ecb', 'aes-256-cbc', 'aes-256-ctr', 'aes-256-cfb', 'aes-256-ofb']) {
  for (const iv of ivs) {
    try {
      const c = crypto.createDecipheriv(algo, key, iv);
      c.setAutoPadding(false);
      const out = Buffer.concat([c.update(data), c.final()]);
      const s = out.toString('latin1');
      const printable = [...s].filter(ch => ch === '\r' || ch === '\n' || ch === '\t' || (ch >= ' ' && ch <= '~')).length / s.length;
      console.log(algo, iv.toString('hex').slice(0, 12), 'printable', printable.toFixed(2), JSON.stringify(s.slice(0, 32)));
    } catch (e) { console.log(algo, 'ERR', e.message.slice(0, 40)); }
  }
}
