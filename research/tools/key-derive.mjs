import crypto from 'node:crypto';
const target = 'aaea10472ccc7c03e451096fab5c7ef48ab43643bdcc06d44261b0ff692bb13a';
const xuid = 0x7952987a;
const candidates = new Map();
const b8 = Buffer.alloc(8); b8.writeBigUInt64LE(BigInt(xuid));
const b8be = Buffer.alloc(8); b8be.writeBigUInt64BE(BigInt(xuid));
const b4 = Buffer.alloc(4); b4.writeUInt32LE(xuid);
const b4be = Buffer.alloc(4); b4be.writeUInt32BE(xuid);
candidates.set('u64le', b8); candidates.set('u64be', b8be);
candidates.set('u32le', b4); candidates.set('u32be', b4be);
for (const s of ['7952987a', '0000000000000000000000007952987a', '00000000-0000-0000-0000-00007952987a',
  '-00000000-0000-0000-0000-00007952987a', '0009000000000001', 'GTA VI', 'gta-vi']) {
  candidates.set('ascii:' + s, Buffer.from(s));
  candidates.set('utf16:' + s, Buffer.from(s, 'utf16le'));
}
for (const [name, buf] of candidates) {
  const h = crypto.createHash('sha256').update(buf).digest('hex');
  if (h === target) console.log('MATCH', name);
  else if (h.slice(0, 8) === target.slice(0, 8)) console.log('PREFIX MATCH', name, h);
}
console.log('checked', candidates.size, 'candidates; target', target.slice(0, 16));
