// SHA-256 with an injectable mid-state. The story integrity trailer continues
// a hash whose initial state comes from the trailer tables, so this module
// exposes the raw compression function instead of only a one-shot digest.

const IV = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
];

// Fractional cube roots of the first primes (FIPS 180-4).
const K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

const rotr = (v, n) => ((v >>> n) | (v << (32 - n)));

/** One SHA-256 compression step: eight words in, eight words out. */
export function compress(state, block) {
  if (state.length !== 8 || block.length !== 64) {
    throw new RangeError('Expected eight state words and a 64-byte block.');
  }
  const dv = new DataView(block.buffer, block.byteOffset, block.byteLength);
  const w = new Uint32Array(64);
  for (let i = 0; i < 16; i++) w[i] = dv.getUint32(i * 4, false);
  for (let i = 16; i < 64; i++) {
    const x = w[i - 15], y = w[i - 2];
    w[i] = (w[i - 16] + (rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)) + w[i - 7] +
            (rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10))) >>> 0;
  }
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = 0; i < 64; i++) {
    const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0;
    const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
    h = g; g = f; f = e;
    e = (d + t1) >>> 0;
    d = c; c = b; b = a;
    a = (t1 + t2) >>> 0;
  }
  return [a, b, c, d, e, f, g, h].map((v, i) => (v + state[i]) >>> 0);
}

/**
 * Hash `input` as a continuation of `processed` bytes whose running state is
 * `initial` (default: a fresh hash). `processed` must be a multiple of 64.
 */
export function continueHash(input, initial = IV, processed = 0n) {
  if (typeof processed !== 'bigint' || processed < 0n || processed % 64n) {
    throw new RangeError('Processed count must be a nonnegative multiple of 64.');
  }
  const bits = (processed + BigInt(input.length)) * 8n;
  if (bits > 0xffffffffffffffffn) throw new RangeError('SHA-256 length overflow.');
  const padded = new Uint8Array(Math.ceil((input.length + 9) / 64) * 64);
  padded.set(input);
  padded[input.length] = 0x80;
  const dv = new DataView(padded.buffer);
  dv.setBigUint64(padded.length - 8, bits, false);
  let state = Array.from(initial);
  for (let at = 0; at < padded.length; at += 64) {
    state = compress(state, padded.subarray(at, at + 64));
  }
  const out = new Uint8Array(32);
  const odv = new DataView(out.buffer);
  state.forEach((v, i) => odv.setUint32(i * 4, v, false));
  return out;
}
