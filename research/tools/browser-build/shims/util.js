function isDeepStrictEqual(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every(k => Object.hasOwn(b, k) && isDeepStrictEqual(a[k], b[k]));
}
const TextDecoder = globalThis.TextDecoder;
const TextEncoder = globalThis.TextEncoder;
module.exports = { isDeepStrictEqual, TextDecoder, TextEncoder };
