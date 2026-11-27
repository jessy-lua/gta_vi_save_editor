import fs from 'node:fs';
import zlib from 'node:zlib';

const ROOT = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a';
const f0 = fs.readFileSync(`${ROOT}/SARC0015~f3ad35e1a05a7da0/v3/0`);
const payload = f0.subarray(0x170);

function entropy(buf) {
  const h = new Uint32Array(256);
  for (const b of buf) h[b]++;
  let e = 0;
  for (const v of h) if (v) { const q = v / buf.length; e -= q * Math.log2(q); }
  return e;
}

console.log('payload length', payload.length, 'entropy', entropy(payload).toFixed(3));

// Known magic numbers anywhere in the file
const magics = {
  zstd: [0x28, 0xb5, 0x2f, 0xfd], lz4frame: [0x04, 0x22, 0x4d, 0x18], xz: [0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00],
  gzip: [0x1f, 0x8b], lz4block: [0x04, 0x22, 0x4d, 0x18], zip: [0x50, 0x4b, 0x03, 0x04],
  bsd: [0x1f, 0x9d], zlib: [0x78], brotli: null, oodle: null
};
for (const [name, m] of Object.entries(magics)) {
  if (!m) continue;
  const hits = [];
  for (let i = 0; i + m.length <= f0.length; i++) {
    let ok = true;
    for (let j = 0; j < m.length; j++) if (f0[i + j] !== m[j]) { ok = false; break; }
    if (ok) hits.push(i);
  }
  console.log(`${name} magic hits: ${hits.length ? hits.slice(0, 10).join(',') : 'none'}`);
}

// Sweep offsets for zlib / raw-deflate
let best = null;
for (let off = 0; off <= 1024; off++) {
  for (const [kind, fn] of [['zlib', b => zlib.inflateSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH })], ['raw', b => zlib.inflateRawSync(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH })]]) {
    try {
      const out = fn(payload.subarray(off));
      if (!best || out.length > best.len) best = { off, kind, len: out.length, head: out.subarray(0, 40).toString('latin1') };
    } catch { /* ignore */ }
  }
}
console.log('inflate sweep best:', best);

// LZ4 / snappy-ish: try every 4-byte-aligned offset for LZ4 block decode
function tryLz4Block(buf) {
  // literal-only / minimal LZ4 block: token, then literal length, literals
  const out = [];
  let i = 0;
  while (i < buf.length) {
    const token = buf[i++];
    let litLen = token >> 4;
    if (litLen === 15) { let s; do { s = buf[i++]; litLen += s; } while (s === 255); }
    if (i + litLen > buf.length) return null;
    out.push(...buf.subarray(i, i + litLen)); i += litLen;
    if (i >= buf.length) break;
    const off = buf[i] | (buf[i + 1] << 8); i += 2;
    let matchLen = token & 15;
    if (matchLen === 15) { let s; do { s = buf[i++]; matchLen += s; } while (s === 255); }
    matchLen += 4;
    if (off === 0) return null;
    for (let k = 0; k < matchLen; k++) out.push(out[out.length - off]);
  }
  return Buffer.from(out);
}
for (const off of [0, 4, 8, 16]) {
  const r = tryLz4Block(payload.subarray(off));
  console.log(`lz4block@${off}:`, r ? `decoded ${r.length} bytes` : 'fail');
}

// Is the tail of the payload structured? check for a low-entropy tail
for (const len of [64, 256, 1024, 4096, 16384]) {
  console.log(`entropy last ${len}: ${entropy(payload.subarray(payload.length - len)).toFixed(3)}  first ${len}: ${entropy(payload.subarray(0, len)).toFixed(3)}`);
}
