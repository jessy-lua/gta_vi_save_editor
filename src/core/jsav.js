// The indexed JSAV v3 document: the decoded form of every story slot.
//
// Layout of a JSAV blob:
//   +0   magic "JSAV", version 3 (u32 each)
//   +8   code block count, +12 script block count (u32 each)
//   +16  index: one 20-byte entry per block. Bytes 12..16 hold the block's
//        JSON offset, 16..20 its JSON length; the other bytes repeat the
//        block's 12-byte identity header.
//   start (16-byte aligned)  the JSON document itself
//   end   trailing NUL padding up to a 16-byte boundary
//
// The JSON root is `{ CodeSaveBlocks: [...], ScriptSaveBlocks: [...] }` and
// the index must agree with the exact token ranges of the array elements.
// Edits rewrite numeric tokens in place and fix the index offsets, so the
// untouched bytes — and the UTF-8 content — stay byte identical.

import { u32, view } from './bytes.js';

const HEADER = 16;
const ENTRY_SIZE = 20;
const MAX_BLOCKS = 10000;
const JSON_WHITESPACE = new Set([9, 10, 13, 32]);

export const MAGIC = 0x5641534a; // 'JSAV' little endian

// Every block's value is wrapped in a single-key object whose key is the
// Jenkins hash of the exact-case wrapper name; the inner key repeats the
// block's 4-byte identity from the index entry.
export const CODE_BLOCK_KEY = '$0x7a47cb05';    // joaat('CodeSaveBlock')
export const SCRIPT_BLOCK_KEY = '$0x24d043f2';  // joaat('ScriptSaveBlock')

function asBytes(data) {
  const bytes = view(data);
  if (bytes.length < HEADER || bytes[0] !== 0x4a || bytes[1] !== 0x53 ||
      bytes[2] !== 0x41 || bytes[3] !== 0x56) {
    throw new Error('Not a JSAV document.');
  }
  if (u32(bytes, 4) !== 3) throw new Error('Unsupported JSAV version.');
  return bytes;
}

function pad16(n) { return Math.ceil(n / 16) * 16; }

/**
 * Parse a JSAV document. Returns:
 *   root      the parsed JSON tree
 *   entries   per-block { at, start, size, value } index rows
 *   numbers   map from JSON path string → { path, start, end, value, token }
 *   duplicates set of path strings that appear more than once (ambiguous keys)
 *   start/end byte bounds of the JSON region, plus codes/scripts counts
 */
export function parseDocument(data) {
  const bytes = asBytes(data);
  const codes = u32(bytes, 8), scripts = u32(bytes, 12);
  const count = codes + scripts;
  const start = pad16(HEADER + count * ENTRY_SIZE);
  if (count > MAX_BLOCKS || start > bytes.length) throw new Error('Invalid JSAV index.');
  let end = bytes.length;
  while (end > start && bytes[end - 1] === 0) end--;
  // Alignment contract: the whole document is 16-byte aligned, the trailing
  // pad is shorter than one block and the gap after the index table is zero.
  if (bytes.length % 16 !== 0 || bytes.length - end >= 16) {
    throw new Error('Unsupported JSAV alignment or trailing padding.');
  }
  for (let i = HEADER + count * ENTRY_SIZE; i < start; i++) {
    if (bytes[i] !== 0) throw new Error('Unsupported JSAV index padding.');
  }
  const root = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, end)));
  if (!Array.isArray(root.CodeSaveBlocks) || !Array.isArray(root.ScriptSaveBlocks) ||
      root.CodeSaveBlocks.length !== codes || root.ScriptSaveBlocks.length !== scripts) {
    throw new Error('JSAV block count mismatch.');
  }

  // Index rows. The 12 identity bytes must match the block's own header, the
  // offsets must be ordered, and each indexed range must decode to the same
  // value as the corresponding array element.
  const blocks = [...root.CodeSaveBlocks, ...root.ScriptSaveBlocks];
  const entries = [];
  let previousEnd = start;
  for (let i = 0; i < count; i++) {
    const at = HEADER + i * ENTRY_SIZE;
    const pos = u32(bytes, at + 12), size = u32(bytes, at + 16);
    if (pos < start || pos + size > end) throw new Error('JSAV indexed range out of bounds.');
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(pos, pos + size)));
    if (!deepEqual(value, blocks[i])) throw new Error('JSAV index and document disagree.');
    // The entry's first four bytes are the block identity, repeated as the
    // single key inside the block's wrapper object.
    const label = '$0x' + u32(bytes, at).toString(16).padStart(8, '0');
    const wrapper = value?.[i < codes ? CODE_BLOCK_KEY : SCRIPT_BLOCK_KEY];
    if (!wrapper || typeof wrapper !== 'object' || Array.isArray(wrapper) ||
        Object.keys(wrapper).length !== 1 || !(label in wrapper)) {
      throw new Error(`Invalid JSAV indexed block identity (entry ${i}, label ${label}).`);
    }
    if (pos < previousEnd) throw new Error('JSAV indexed blocks overlap or are unordered.');
    previousEnd = pos + size;
    entries.push({ at, start: pos, size, value });
  }

  // Token scan: record the byte range of every number and detect keys used
  // more than once anywhere in the document (edits through such a path would
  // be ambiguous).
  const duplicates = new Set();
  const numbers = new Map();
  let p = start;
  const whitespace = () => { while (p < end && JSON_WHITESPACE.has(bytes[p])) p++; };
  function readString() {
    const from = p++;
    while (p < end) {
      const c = bytes[p++];
      if (c === 92 /* \ */) { p++; continue; }
      if (c === 34 /* " */) return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(from, p)));
    }
    throw new Error('Unterminated JSON string.');
  }
  function value(path, depth = 0) {
    if (depth > 128) throw new Error('JSON nesting limit exceeded.');
    whitespace();
    const c = bytes[p];
    if (c === 123 /* { */) {
      p++;
      const seen = new Set();
      whitespace();
      if (bytes[p] === 125 /* } */) { p++; return; }
      for (;;) {
        whitespace();
        if (bytes[p] !== 34) throw new Error('Expected JSON object key.');
        const key = readString();
        const pathKey = JSON.stringify([...path, key]);
        if (seen.has(key)) duplicates.add(pathKey);
        seen.add(key);
        whitespace();
        if (bytes[p++] !== 58 /* : */) throw new Error('Expected ":" after JSON key.');
        value([...path, key], depth + 1);
        whitespace();
        const sep = bytes[p++];
        if (sep === 125) return;
        if (sep !== 44 /* , */) throw new Error('Expected "," or "}" in JSON object.');
      }
    }
    if (c === 91 /* [ */) {
      p++;
      whitespace();
      if (bytes[p] === 93 /* ] */) { p++; return; }
      let i = 0;
      for (;;) {
        whitespace();
        const begin = p;
        value([...path, i], depth + 1);
        // Top-level block arrays must match the index rows byte for byte.
        if (path.length === 1 && (path[0] === 'CodeSaveBlocks' || path[0] === 'ScriptSaveBlocks')) {
          const entry = entries[i + (path[0] === 'CodeSaveBlocks' ? 0 : codes)];
          if (!entry || entry.start !== begin || entry.size !== p - begin) {
            throw new Error('JSAV index differs from the exact token range.');
          }
        }
        i++;
        whitespace();
        const sep = bytes[p++];
        if (sep === 93) return;
        if (sep !== 44) throw new Error('Expected "," or "]" in JSON array.');
      }
    }
    if (c === 34) { readString(); return; }
    const from = p;
    while (p < end && !JSON_WHITESPACE.has(bytes[p]) && bytes[p] !== 44 && bytes[p] !== 93 && bytes[p] !== 125) p++;
    const token = new TextDecoder('ascii').decode(bytes.subarray(from, p));
    if (/^[-0-9]/.test(token)) {
      const n = Number(token);
      if (Number.isFinite(n)) numbers.set(JSON.stringify(path), { path, start: from, end: p, value: n, token });
    } else if (token !== 'true' && token !== 'false' && token !== 'null') {
      throw new Error(`Unexpected JSON scalar "${token}".`);
    }
  }
  value([]);
  whitespace();
  if (p !== end) throw new Error('Trailing JSON data in JSAV document.');

  return { data: bytes, root, entries, numbers, duplicates, start, end, codes, scripts };
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ak = Object.keys(a), bk = Object.keys(b);
  if (ak.length !== bk.length) return false;
  for (const k of ak) if (!deepEqual(a[k], b[k])) return false;
  return true;
}

/**
 * Rewrite numbers in the document. `changes` is a list of
 * { path, value } where path is the JSON path (array of keys / indices) of a
 * number and value its new nonnegative safe integer. Index offsets are fixed
 * up for the size delta of every edit.
 */
export function patchNumbers(doc, changes) {
  const edits = changes.map(({ path, value }) => {
    // A key that occurs twice makes the edit path ambiguous even when the
    // repeat is not on the edited branch itself.
    for (let i = 1; i <= path.length; i++) {
      if (doc.duplicates.has(JSON.stringify(path.slice(0, i)))) {
        throw new Error('Ambiguous repeated key on the JSAV edit path.');
      }
    }
    const original = doc.numbers.get(JSON.stringify(path));
    if (!original) throw new Error('Unknown numeric path in JSAV document.');
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new Error('Only nonnegative safe integers are editable.');
    }
    const bytes = new TextEncoder().encode(String(value));
    return { ...original, bytes, delta: bytes.length - (original.end - original.start) };
  }).sort((a, b) => a.start - b.start);
  for (let i = 1; i < edits.length; i++) {
    if (edits[i].start < edits[i - 1].end) throw new Error('Overlapping JSAV edits.');
  }
  if (!edits.length || edits.every(e => new TextDecoder().decode(e.bytes) === e.token)) {
    return new Uint8Array(doc.data);
  }
  // Splice the edited tokens, then re-pad to the 16-byte boundary.
  const chunks = [];
  let p = 0;
  for (const e of edits) {
    chunks.push(doc.data.subarray(p, e.start), e.bytes);
    p = e.end;
  }
  chunks.push(doc.data.subarray(p, doc.end));
  let rawLength = 0;
  for (const c of chunks) rawLength += c.length;
  const out = new Uint8Array(pad16(rawLength));
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  // Fix the index rows: entries entirely before an edit shift; entries that
  // contain an edit grow; an edit crossing a block boundary is invalid.
  for (const entry of doc.entries) {
    let shift = 0, growth = 0;
    for (const e of edits) {
      if (e.end <= entry.start) shift += e.delta;
      else if (e.start >= entry.start && e.end <= entry.start + entry.size) growth += e.delta;
      else if (e.start < entry.start + entry.size && e.end > entry.start) {
        throw new Error('JSAV edit crosses an indexed block boundary.');
      }
    }
    out[entry.at + 12] = (entry.start + shift) & 0xff;
    out[entry.at + 13] = ((entry.start + shift) >> 8) & 0xff;
    out[entry.at + 14] = ((entry.start + shift) >> 16) & 0xff;
    out[entry.at + 15] = ((entry.start + shift) >> 24) & 0xff;
    out[entry.at + 16] = (entry.size + growth) & 0xff;
    out[entry.at + 17] = ((entry.size + growth) >> 8) & 0xff;
    out[entry.at + 18] = ((entry.size + growth) >> 16) & 0xff;
    out[entry.at + 19] = ((entry.size + growth) >> 24) & 0xff;
  }
  // Verify: reparse and confirm every edit landed where it was aimed.
  const checked = parseDocument(out);
  for (const e of edits) {
    if (checked.numbers.get(JSON.stringify(e.path))?.value !== Number(new TextDecoder().decode(e.bytes))) {
      throw new Error('JSAV edit verification failed.');
    }
  }
  return out;
}
