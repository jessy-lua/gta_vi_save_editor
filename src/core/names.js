// Hash-name dictionary: recovers readable names for the $0x… keys found in
// save documents. Built from the community hash database (see
// tools/build-hash-names.mjs); tier 3 = database entry, tier 0 = unknown.

import namesJson from '../data/hash-names.json' with { type: 'json' };

const BY_HASH = new Map(Object.entries(namesJson));

export const TIERS = { DATABASE: 3 };

/**
 * Look up a hash key. Accepts '80cbcb44', '0x80cbcb44' or '$0x80cbcb44'.
 * Returns { name, rank, source } or null.
 */
export function lookup(key) {
  const id = normalizeId(key);
  if (!id) return null;
  const entry = BY_HASH.get(id);
  if (!entry) return null;
  return { name: entry[0], rank: entry[1], source: entry[2] };
}

/** The best display name for a hash key, with its confidence tier. */
export function displayName(key) {
  const entry = lookup(key);
  if (!entry) return null;
  const tier = entry.rank >= 3 ? 'verified' : entry.rank >= 2 ? 'likely' : 'resolved';
  return { name: entry.name, tier, source: entry.source };
}

/** All known names as [hash, name] pairs (for the hash-lab crack list). */
export function allNames() {
  return BY_HASH;
}

export function normalizeId(key) {
  const m = /^(?:\$?0x)?([0-9a-fA-F]{8})$/.exec(String(key || '').trim());
  return m ? m[1].toLowerCase() : null;
}
