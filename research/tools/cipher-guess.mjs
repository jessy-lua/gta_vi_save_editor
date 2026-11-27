import fs from 'node:fs';
import crypto from 'node:crypto';
const key = Buffer.from('aaea10472ccc7c03e451096fab5c7ef48ab43643bdcc06d44261b0ff692bb13a', 'hex');
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/';
const raw = fs.readFileSync(base + 'SARC0014~f3ad36e1a05a7f53/v2/0');
const data = raw.subarray(0x180, 0x380);
function score(out) {
  const s = out.toString('latin1');
  const pr = [...s].filter(c => c === '\r' || c === '\n' || c === '\t' || (c >= ' ' && c <= '~')).length / s.length;
  return { pr, head: JSON.stringify(s.slice(0, 40)) };
}
const modes = {
  sha_key_ctr: () => { let o = Buffer.alloc(0), c = 0; while (o.length < 512) { const b = Buffer.alloc(4); b.writeUInt32LE(c++); o = Buffer.concat([o, crypto.createHash('sha256').update(Buffer.concat([key, b])).digest()]); } return o; },
  sha_ctr_key: () => { let o = Buffer.alloc(0), c = 0; while (o.length < 512) { const b = Buffer.alloc(4); b.writeUInt32LE(c++); o = Buffer.concat([o, crypto.createHash('sha256').update(Buffer.concat([b, key])).digest()]); } return o; },
  sha_keyxor: () => { let o = Buffer.alloc(0), c = 0; while (o.length < 512) { const b = Buffer.alloc(32); key.copy(b); b.writeUInt32LE(c++, 0); o = Buffer.concat([o, crypto.createHash('sha256').update(b).digest()]); } return o; },
  hmac_ctr: () => { let o = Buffer.alloc(0), c = 0; while (o.length < 512) { const b = Buffer.alloc(4); b.writeUInt32LE(c++); o = Buffer.concat([o, crypto.createHmac('sha256', key).update(b).digest()]); } return o; },
  key_repeat: () => Buffer.concat(Array.from({ length: 16 }, () => key)),
};
for (const [name, gen] of Object.entries(modes)) {
  const ks = gen();
  const out = Buffer.from(data);
  for (let i = 0; i < out.length; i++) out[i] ^= ks[i % ks.length];
  const sc = score(out);
  console.log(name, 'printable', sc.pr.toFixed(2), sc.head);
}
