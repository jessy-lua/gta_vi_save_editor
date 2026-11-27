import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a';
const SLOTS = [
  ['Player~333dc56ddffd8ea0', 'v17'],
  ['SARC0015~f3ad35e1a05a7da0', 'v3'],
  ['SettingsProfileSettings~0b4e25fca06268d0', 'v3']
];

function joaat(s) {
  let h = 0; s = String(s);
  for (let i = 0; i < s.length; i++) { h = (h + s.charCodeAt(i)) >>> 0; h = (h + (h << 10)) >>> 0; h = (h ^ (h >>> 6)) >>> 0; }
  h = (h + (h << 3)) >>> 0; h = (h ^ (h >>> 11)) >>> 0; h = (h + (h << 15)) >>> 0; return h >>> 0;
}

const crcTable = (poly, ref = true) => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = ref ? ((c & 1) ? ((c >>> 1) ^ poly) : (c >>> 1)) : ((c & 0x80) ? ((c << 1) ^ poly) : (c << 1)); t[n] = c >>> 0; }
  return t;
};
const mkCrc = (poly, ref, init, xor) => {
  const t = crcTable(poly, ref);
  return (buf) => { let c = init >>> 0; for (const b of buf) { if (ref) c = (c >>> 8) ^ t[(c ^ b) & 0xff]; else c = ((c << 8) ^ t[((c >>> 24) ^ b) & 0xff]) >>> 0; } return (c ^ xor) >>> 0; };
};
const crc32 = mkCrc(0xEDB88320, true, 0xFFFFFFFF, 0xFFFFFFFF);
const crc32c = mkCrc(0x82F63B78, true, 0xFFFFFFFF, 0xFFFFFFFF);
const crc32be = mkCrc(0x04C11DB7, false, 0xFFFFFFFF, 0xFFFFFFFF);
const crc64ecma = null;

// 64-bit variants via BigInt
function crc64(poly, init, xor, refIn, refOut) {
  const t = new BigUint64Array(256);
  for (let n = 0; n < 256; n++) { let c = BigInt(n); for (let k = 0; k < 8; k++) c = refIn ? ((c & 1n) ? ((c >> 1n) ^ poly) : (c >> 1n)) : (((c & 0x8000000000000000n) ? ((c << 1n) ^ poly) : (c << 1n)) & 0xFFFFFFFFFFFFFFFFn); t[n] = c; }
  return (buf) => {
    let c = init;
    for (const b of buf) {
      if (refIn) c = (c >> 8n) ^ t[Number((c ^ BigInt(b)) & 0xffn)];
      else { c = ((c << 8n) & 0xFFFFFFFFFFFFFFFFn) ^ t[Number(((c >> 56n) ^ BigInt(b)) & 0xffn)]; }
    }
    return (c ^ xor) & 0xFFFFFFFFFFFFFFFFn;
  };
}
const crc64iso = crc64(0xD800000000000000n, 0xFFFFFFFFFFFFFFFFn, 0xFFFFFFFFFFFFFFFFn, true, true);
const crc64ecmaB = crc64(0xC96C5795D7870F42n, 0xFFFFFFFFFFFFFFFFn, 0xFFFFFFFFFFFFFFFFn, true, true);
const crc64jones = crc64(0x95AC9329AC4BC9B5n, 0xFFFFFFFFFFFFFFFFn, 0xFFFFFFFFFFFFFFFFn, true, true);

const M = (1n << 64n) - 1n;
const rot = (x, r) => (((x << BigInt(r)) | (x >> BigInt(64 - r))) & M);
const P1 = 11400714785074694791n, P2 = 14029467366897019727n, P3 = 1609587929392839161n, P4 = 9650029242287828579n, P5 = 2870177450012600261n;
function xxh64(buf, seed = 0n) {
  const len = buf.length; let h = 0n, i = 0;
  const rd64 = o => buf.readBigUInt64LE(o);
  if (len >= 32) {
    let v1 = (seed + P1 + P2) & M, v2 = (seed + P2) & M, v3 = seed & M, v4 = (seed - P1) & M;
    const rnd = (a, v) => { a = (a + (v * P2)) & M; a = rot(a, 31); return (a * P1) & M; };
    while (i + 32 <= len) { v1 = rnd(v1, rd64(i)); v2 = rnd(v2, rd64(i + 8)); v3 = rnd(v3, rd64(i + 16)); v4 = rnd(v4, rd64(i + 24)); i += 32; }
    h = (rot(v1, 1) + rot(v2, 7) + rot(v3, 12) + rot(v4, 18)) & M;
    const mrg = (a, v) => { v = (v * P2) & M; v = rot(v, 31); v = (v * P1) & M; a ^= v; a = (a * P1 + P4) & M; return a; };
    h = mrg(h, v1); h = mrg(h, v2); h = mrg(h, v3); h = mrg(h, v4);
  } else h = (seed + P5) & M;
  h = (h + BigInt(len)) & M;
  while (i + 8 <= len) { let k = (rd64(i) * P2) & M; k = rot(k, 31); k = (k * P1) & M; h ^= k; h = (rot(h, 27) * P1 + P4) & M; i += 8; }
  if (i + 4 <= len) { h ^= (BigInt(buf.readUInt32LE(i)) * P1) & M; h = (rot(h, 23) * P2 + P3) & M; i += 4; }
  while (i < len) { h ^= (BigInt(buf[i]) * P5) & M; h = (rot(h, 11) * P1) & M; i++; }
  h ^= h >> 33n; h = (h * P2) & M; h ^= h >> 29n; h = (h * P3) & M; h ^= h >> 32n; return h;
}
function murmur3_32(buf, seed = 0) {
  let h = seed >>> 0; const c1 = 0xcc9e2d51, c2 = 0x1b873593; const len = buf.length; const n = len & ~3;
  for (let i = 0; i < n; i += 4) {
    let k = (buf[i] | (buf[i + 1] << 8) | (buf[i + 2] << 16) | (buf[i + 3] << 24)) >>> 0;
    k = Math.imul(k, c1) >>> 0; k = ((k << 15) | (k >>> 17)) >>> 0; k = Math.imul(k, c2) >>> 0;
    h = (h ^ k) >>> 0; h = ((h << 13) | (h >>> 19)) >>> 0; h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
  }
  let k1 = 0; const tail = len & 3;
  if (tail >= 3) k1 ^= buf[n + 2] << 16; if (tail >= 2) k1 ^= buf[n + 1] << 8; if (tail >= 1) { k1 ^= buf[n]; k1 = Math.imul(k1, c1) >>> 0; k1 = ((k1 << 15) | (k >>> 17)) >>> 0; k1 = Math.imul(k1, c2) >>> 0; h = (h ^ k1) >>> 0; }
  h = (h ^ len) >>> 0; h = (h ^ (h >>> 16)) >>> 0; h = Math.imul(h, 0x85ebca6b) >>> 0; h = (h ^ (h >>> 13)) >>> 0; h = Math.imul(h, 0xc2b2ae35) >>> 0; h = (h ^ (h >>> 16)) >>> 0; return h >>> 0;
}
const h64le = v => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b.toString('hex'); };
const h32le = v => { const b = Buffer.alloc(4); b.writeUInt32LE(v >>> 0); return b.toString('hex'); };

for (const [slot, ver] of SLOTS) {
  const f0 = fs.readFileSync(path.join(ROOT, slot, ver, '0'));
  const f1 = fs.readFileSync(path.join(ROOT, slot, ver, '1'));
  const target = f1.subarray(8, 16).toString('hex');
  const f0h = f0.subarray(0x160, 0x164).toString('hex');
  const payload = f0.subarray(0x170);
  console.log(`\n=== ${slot}`);
  console.log(`  file1[8..16] target = ${target}`);
  console.log(`  file0[0x160] u32    = ${f0h}`);
  const ranges = {
    file0: f0, payload, hdr: f0.subarray(0, 0x170), hdr160: f0.subarray(0, 0x160),
    payloadNoName: payload.subarray(16), name: Buffer.from(slot, 'utf8'),
    file0NoHdr: f0.subarray(0x170), file1: f1, file1NoHash: f1.subarray(0, 8)
  };
  const algos = {
    'crc32': b => h32le(crc32(b)), 'crc32c': b => h32le(crc32c(b)), 'crc32be': b => h32le(crc32be(b)),
    'crc64iso': b => h64le(crc64iso(b)), 'crc64ecma': b => h64le(crc64ecmaB(b)), 'crc64jones': b => h64le(crc64jones(b)),
    'xxh64': b => h64le(xxh64(b)), 'murmur3': b => h32le(murmur3_32(b)),
    'md5': b => crypto.createHash('md5').update(b).digest('hex'),
    'sha1': b => crypto.createHash('sha1').update(b).digest('hex'),
    'sha256': b => crypto.createHash('sha256').update(b).digest('hex'),
    'sha512': b => crypto.createHash('sha512').update(b).digest('hex'),
    'blake2b': b => crypto.createHash('blake2b512').update(b).digest('hex'),
    'blake2s': b => crypto.createHash('blake2s256').update(b).digest('hex'),
    'joaat': b => h32le(joaat(b.toString('utf8'))),
    'sha3': b => crypto.createHash('sha3-256').update(b).digest('hex')
  };
  for (const [rn, r] of Object.entries(ranges)) {
    for (const [an, fn] of Object.entries(algos)) {
      let s; try { s = fn(r); } catch { continue; }
      const le = Buffer.from(s.slice(0, 16), 'hex').reverse().toString('hex');
      if (s.slice(0, 16) === target || le === target) console.log(`   *** MATCH target: ${an} over ${rn} -> ${s}`);
      if (s.slice(0, 8) === f0h || Buffer.from(s.slice(0, 8), 'hex').reverse().toString('hex') === f0h)
        console.log(`   *** MATCH file0[0x160]: ${an} over ${rn} -> ${s}`);
    }
  }
}
