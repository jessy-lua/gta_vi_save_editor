// Jenkins one-at-a-time hashing, in the two variants the save format uses.
//
// 1. Unsigned joaat: names of settings fields ("fHealth" -> 0x0834e1d0).
//    Case sensitive — only the exact casing used by the game reproduces the
//    stored hash.
// 2. Signed variant: the game reads input as a *signed* char when it computes
//    the Save Game Header hashes, so bytes above 0x7f subtract instead of add.

export function joaat(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (h + str.charCodeAt(i)) >>> 0;
    h = (h + (h << 10)) >>> 0; // h * 1025
    h = (h ^ (h >>> 6)) >>> 0;
  }
  return finish(h);
}

// The avalanche step the game applies to every hash it stores.
export function finish(h) {
  h = (h + (h << 3)) >>> 0; // h * 9
  h = (h ^ (h >>> 11)) >>> 0;
  h = (h + (h << 15)) >>> 0; // h * 32769
  return h >>> 0;
}

// Jenkins OAAT over a byte range with signed-char input and no finisher.
export function accumulateSigned(data, from, to, seed = 0) {
  let h = seed >>> 0;
  for (let i = from; i < to; i++) {
    const value = data[i] << 24 >> 24; // signed char
    let t = (h + value) >>> 0;
    t = (t + (t << 10)) >>> 0; // t * 1025
    h = (t ^ (t >>> 6)) >>> 0;
  }
  return h >>> 0;
}

export function hashRangeSigned(data, from, to, seed = 0) {
  return finish(accumulateSigned(data, from, to, seed));
}

export function hashHex(str) {
  return '0x' + joaat(str).toString(16).padStart(8, '0');
}

// Item and catalog names hash their lowercase form ("currency_cash").
export function joaatLower(name) {
  return joaat(String(name).toLowerCase());
}

// Key shape used inside JSAV documents: "$0x0834e1d0".
export function hashKey(name) {
  return '$' + hashHex(name);
}

export function hashKeyToId(key) {
  const match = /^\$0x([0-9a-fA-F]{8})$/.exec(String(key || ''));
  return match ? match[1].toLowerCase() : null;
}

export function idToHashKey(id) {
  return '$0x' + String(id).toLowerCase();
}
