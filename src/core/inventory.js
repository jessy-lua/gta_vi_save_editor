// Inventory rows inside the story document: parallel arrays of guids, parent
// indices, item hashes, slot hashes, quantities and equipped flags, each row
// registered through the owner's registration column. Wide identifiers are
// compared using their original JSON tokens, never IEEE doubles.

import { joaatLower } from './joaat.js';

export const KEYS = {
  main: '$0xfc8f2620',
  guid: '$0xb4bfeab1',
  parent: '$0xc5730137',
  item: '$0xbe8e255c',
  slot: '$0x12ae4287',
  qty: '$0xe3fead7a',
  flag: '$0x63b44f39',
  registration: '$0xabb1e011',
  parents: '$0xd558e4da'
};

export function locate(root, key) {
  const found = [];
  function walk(node, path) {
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      const next = [...path, Array.isArray(node) ? Number(k) : k];
      if (k === key) found.push({ value: v, path: next });
      walk(v, next);
    }
  }
  walk(root, []);
  return found;
}

export function column(value, path) {
  if (Array.isArray(value)) return { values: value, path };
  if (Array.isArray(value?.$data)) return { values: value.$data, path: [...path, '$data'] };
  if (value && ['int_array', 'int64_array'].includes(value.$content) && !Object.hasOwn(value, '$data')) {
    return { values: [], path: [...path, '$data'] };
  }
  throw new Error('Unsupported inventory column.');
}

export function at(root, path) {
  return path.reduce((node, k) => node[k], root);
}

function exact(doc, path, value) {
  const token = doc.numbers.get(JSON.stringify(path));
  if (token) {
    if (!/^-?\d+$/.test(token.token)) throw new Error('Nonintegral identifier.');
    return BigInt(token.token).toString();
  }
  if (typeof value === 'string') return value;
  throw new Error('Missing exact identifier token.');
}

/** Every inventory in the document, with rows and their provenance. */
export function readInventories(doc) {
  return locate(doc.root, KEYS.main).map(({ value: main, path: p }) => {
    const owner = at(doc.root, p.slice(0, -1));
    const cols = Object.fromEntries(
      ['guid', 'parent', 'item', 'slot', 'qty', 'flag'].map(k => [k, column(main[KEYS[k]], [...p, KEYS[k]])]));
    const length = cols.item.values.length;
    if (Object.values(cols).some(c => c.values.length !== length)) {
      throw new Error('Unequal inventory columns.');
    }
    const parents = column(owner[KEYS.parents], [...p.slice(0, -1), KEYS.parents]);
    const reg = column(owner[KEYS.registration], [...p.slice(0, -1), KEYS.registration]);
    const ids = cols.guid.values.map((v, i) => exact(doc, [...cols.guid.path, i], v));
    if (new Set(ids).size !== ids.length) throw new Error('Ambiguous exact GUID.');
    const parentIds = parents.values.map((v, i) => exact(doc, [...parents.path, i], v));
    const rows = cols.item.values.map((hash, i) => {
      const pi = cols.parent.values[i];
      if (!Number.isSafeInteger(pi) || pi < 0 || pi >= parentIds.length) {
        throw new Error('Invalid parent index.');
      }
      const parentRow = ids.indexOf(parentIds[pi]);
      if (!Number.isSafeInteger(hash) || !Number.isSafeInteger(cols.slot.values[i]) ||
          !Number.isSafeInteger(cols.qty.values[i]) || typeof cols.flag.values[i] !== 'boolean') {
        throw new Error('Unsafe inventory scalar.');
      }
      return {
        row: i,
        itemHash: hash,
        slotHash: cols.slot.values[i],
        quantity: cols.qty.values[i],
        equipped: cols.flag.values[i],
        guidLabel: 'row:' + i,
        parentRow: parentRow < 0 ? null : parentRow,
        parentKind: parentRow === i ? 'self' : parentRow < 0 ? 'external' : 'row',
        registered: reg.values.includes(i * 16 + 1),
        quantityPath: [...cols.qty.path, i]
      };
    });
    return {
      inventoryPath: p.slice(0, -1),
      inventoryIndex: p.at(-2),
      rows,
      parallelArraysAgree: true,
      exactGuidUnique: true,
      unsafeGuidCount: cols.guid.values.filter(x => typeof x === 'number' && !Number.isSafeInteger(x)).length,
      parentCount: parents.values.length,
      registrationCount: reg.values.length
    };
  });
}

/** Inventories with known item names resolved (for the UI list). */
export function summarizeInventories(doc) {
  return readInventories(doc).map(v => ({
    ...v,
    rows: v.rows.map(r => ({
      ...r,
      knownName: r.itemHash === joaatLower('currency_cash') ? 'currency_cash'
        : r.itemHash === joaatLower('bank_checking') ? 'bank_checking'
        : r.itemHash === joaatLower('bank_savings') ? 'bank_savings'
        : null
    }))
  }));
}
