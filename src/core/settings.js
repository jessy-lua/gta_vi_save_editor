// The settings profile (ASAV kind 2): a plain JSON payload whose every key
// is the Jenkins hash of the original field name.
//
// Editing keeps the payload byte length: a value that gets shorter is padded
// with insignificant whitespace; one that gets longer borrows whitespace the
// file already has (the tree records every inter-token whitespace run). The
// container sizes therefore never change and the game's bookkeeping stays
// valid. The result is verified by re-parsing and deep-comparing.

import { u32, setU32 } from './bytes.js';
import { isAsav, parseAsav } from './asav.js';
import { dataHash, headerHash } from './signature.js';

export class SettingsDocument {
  constructor(text) {
    this.text = text;
    this.root = parse(text);
  }

  /** All object keys as raw ids ('80cbcb44') in file order. */
  ids() {
    const out = [];
    (function walk(node) {
      if (node.type !== 'object') return;
      for (const child of node.children) {
        out.push(child.key);
        walk(child);
      }
    })(this.root);
    return out;
  }

  /** The node at a path of keys (ids exactly as stored). */
  node(path) {
    let cur = this.root;
    for (const key of path) {
      if (cur.type !== 'object') return null;
      cur = cur.map.get(key);
      if (!cur) return null;
    }
    return cur;
  }

  /**
   * Replace leaf raw tokens. `edits` is a list of { path, raw } where raw is
   * the new JSON token text for the leaf ('true', '7', '"…"', …). The edited
   * text keeps the original byte length; throws when whitespace runs cannot
   * absorb a growth.
   */
  apply(edits) {
    const targets = edits.map(({ path, raw }) => {
      const node = this.node(path);
      if (!node || node.type === 'object') throw new Error('Not an editable leaf: ' + path.join('/'));
      validateRaw(node, raw);
      return { node, raw };
    });
    // Replace tokens (sorted, non-overlapping) into a working string.
    const spans = targets
      .map(t => ({ start: t.node.start, end: t.node.end, raw: t.raw }))
      .sort((a, b) => a.start - b.start);
    for (let i = 1; i < spans.length; i++) {
      if (spans[i].start < spans[i - 1].end) throw new Error('Overlapping edits.');
    }
    let grown = 0;
    let out = '';
    let at = 0;
    for (const s of spans) {
      out += this.text.slice(at, s.start) + s.raw;
      at = s.end;
      grown += s.raw.length - (s.end - s.start);
    }
    out += this.text.slice(at);
    // Whitespace runs (from the ORIGINAL text) absorb the growth.
    const runs = this.whitespaceRuns();
    if (grown > 0) out = shrinkRuns(out, runs, grown, spans);
    else if (grown < 0) out = growRuns(out, runs, -grown, spans);
    // Verify: same length, parses, same value shape.
    if (out.length !== this.text.length) throw new Error('Length balancing failed.');
    const reparsed = new SettingsDocument(out);
    if (!sameValue(this.root, reparsed.root, targets.map(t => t.node.path))) {
      throw new Error('Edited settings do not preserve the document value.');
    }
    return out;
  }

  /** Whitespace spans between tokens, longest first, excluding tiny ': ' gaps. */
  whitespaceRuns() {
    const runs = [];
    let i = 0;
    const n = this.text.length;
    while (i < n) {
      const c = this.text[i];
      if (c === '"') {
        i = skipString(this.text, i);
      } else if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
        const start = i;
        while (i < n && ' \t\n\r'.includes(this.text[i])) i++;
        if (i - start >= 2) runs.push({ start, end: i });
      } else {
        i++;
      }
    }
    return runs.sort((a, b) => (b.end - b.start) - (a.end - a.start));
  }
}

function shrinkRuns(text, runs, needed, spans) {
  // Remove characters from the longest runs (never below one separator
  // character), then apply the cuts in file order.
  const removable = runs
    .map(r => ({ ...r, shift: shiftOf(r.start, spans) }))
    .map(r => ({ start: r.start + r.shift, end: r.end + r.shift, capacity: r.end - r.start - 1 }))
    .filter(r => r.capacity > 0)
    .sort((a, b) => b.capacity - a.capacity);
  let have = needed;
  const cuts = [];
  for (const r of removable) {
    if (have <= 0) break;
    const take = Math.min(r.capacity, have);
    cuts.push({ start: r.start, end: r.start + take });
    have -= take;
  }
  if (have > 0) throw new Error('Not enough padding whitespace for this edit.');
  return splice(text, cuts.sort((a, b) => a.start - b.start));
}

function growRuns(text, runs, needed, spans) {
  // Insert spaces into existing runs (longest first), then apply in file
  // order so the splice stays consistent.
  const growable = runs
    .map(r => ({ ...r, shift: shiftOf(r.start, spans) }))
    .map(r => ({ start: r.start + r.shift, end: r.end + r.shift }))
    .filter(r => r.end - r.start >= 1)
    .sort((a, b) => (b.end - b.start) - (a.end - a.start));
  let have = needed;
  const inserts = [];
  for (const r of growable) {
    if (have <= 0) break;
    const add = Math.min(have, Math.max(1, r.end - r.start));
    inserts.push({ start: r.start, raw: ' '.repeat(add) });
    have -= add;
  }
  if (have > 0) throw new Error('Not enough padding whitespace for this edit.');
  return splice(text, inserts.sort((a, b) => a.start - b.start));
}

function splice(text, cuts) {
  const parts = [];
  let at = 0;
  for (const c of cuts) {
    if (c.raw !== undefined) {
      parts.push(text.slice(at, c.start), c.raw);
      at = c.start;
    } else {
      parts.push(text.slice(at, c.start));
      at = c.end;
    }
  }
  parts.push(text.slice(at));
  return parts.join('');
}

function shiftOf(position, spans) {
  let shift = 0;
  for (const s of spans) {
    if (s.end <= position) shift += s.raw.length - (s.end - s.start);
  }
  return shift;
}

function validateRaw(node, raw) {
  const kind = node.type;
  if (kind === 'boolean') {
    if (raw !== 'true' && raw !== 'false') throw new Error('Expected a boolean token.');
  } else if (kind === 'number') {
    if (node.float) {
      if (!/^-?\d+\.\d+$/.test(raw)) throw new Error('Float fields keep their decimal form.');
    } else if (!/^-?\d+$/.test(raw)) {
      throw new Error('Integer fields take plain digits.');
    }
  } else if (kind === 'string') {
    if (node.key === '$data') {
      const value = JSON.parse(raw);
      if (!/^0x([0-9a-fA-F]{2})*$/.test(value)) throw new Error('$data must be 0x + even hex digits.');
    } else {
      JSON.parse(raw); // must be a valid JSON string
    }
  } else {
    throw new Error('Unsupported leaf type.');
  }
}

function sameValue(a, b, editedPaths) {
  const key = path => path.join('/');
  const edited = new Set(editedPaths.map(key));
  return (function equal(x, y, path) {
    if (x.type !== y.type) return false;
    if (x.type === 'object') {
      if (x.children.length !== y.children.length) return false;
      for (let i = 0; i < x.children.length; i++) {
        if (x.children[i].key !== y.children[i].key) return false;
        if (!equal(x.children[i], y.children[i], [...path, x.children[i].key])) return false;
      }
      return true;
    }
    if (edited.has(key(path))) return true; // edited leaves may differ
    return JSON.stringify(x.value) === JSON.stringify(y.value);
  })(a, b, []);
}

function skipString(text, start) {
  let i = start + 1;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') i += 2;
    else if (c === '"') return i + 1;
    else i++;
  }
  throw new Error('Unterminated string in settings payload.');
}

// ------------------------------------------------------------- order parser

/**
 * Parse JSON preserving member order and raw token ranges. Node shape:
 * { key, type, children, map, value, float, decimals, raw, start, end, path }.
 */
function parse(text) {
  let i = 0;
  const n = text.length;
  const fail = m => { throw new Error(m + ' @ offset ' + i); };
  const ws = () => { while (i < n) { const c = text[i]; if (c === ' ' || c === '\n' || c === '\r' || c === '\t') i++; else break; } };
  function readString() {
    i++;
    let out = '';
    while (i < n) {
      const c = text[i];
      if (c === '\\') {
        i++;
        const e = text[i];
        if (e === 'u') {
          const hx = text.substr(i + 1, 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hx)) fail('Bad \\u escape');
          out += String.fromCharCode(parseInt(hx, 16));
          i += 5;
        } else {
          const map = { '"': '"', '\\': '\\', '/': '/', 'b': '\b', 'f': '\f', 'n': '\n', 'r': '\r', 't': '\t' };
          if (!(e in map)) fail('Bad escape');
          out += map[e];
          i++;
        }
      } else if (c === '"') {
        i++;
        return out;
      } else {
        out += c;
        i++;
      }
    }
    fail('Unterminated string');
  }
  function value(key, path) {
    ws();
    if (i >= n) fail('Unexpected end');
    const c = text[i];
    if (c === '{') {
      i++;
      const node = { key, type: 'object', children: [], map: new Map(), raw: null, start: i - 1, end: 0, path };
      ws();
      if (text[i] === '}') { i++; node.end = i; return node; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail('Expected key string');
        const k = readString();
        if (node.map.has(k)) fail('Duplicate key "' + k + '"');
        ws();
        if (text[i] !== ':') fail('Expected ":"');
        i++;
        const child = value(k, [...path, k]);
        node.children.push(child);
        node.map.set(k, child);
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; node.end = i; return node; }
        fail('Expected "," or "}"');
      }
    }
    if (c === '"') {
      const s = i;
      const v = readString();
      return { key, type: 'string', raw: text.slice(s, i), value: v, start: s, end: i, path };
    }
    if (c === 't' || c === 'f') {
      const w = c === 't' ? 'true' : 'false';
      if (text.substr(i, w.length) !== w) fail('Bad literal');
      i += w.length;
      return { key, type: 'boolean', raw: w, value: c === 't', start: i - w.length, end: i, path };
    }
    if (c === 'n') {
      if (text.substr(i, 4) !== 'null') fail('Bad literal');
      i += 4;
      return { key, type: 'null', raw: 'null', value: null, start: i - 4, end: i, path };
    }
    if (c === '-' || (c >= '0' && c <= '9')) {
      const s = i;
      if (text[i] === '-') i++;
      if (text[i] === '0') i++;
      else if (text[i] >= '1' && text[i] <= '9') { while (i < n && text[i] >= '0' && text[i] <= '9') i++; }
      else fail('Bad number');
      let float = false, decimals = 0;
      if (text[i] === '.') {
        float = true;
        i++;
        const fs = i;
        if (!(text[i] >= '0' && text[i] <= '9')) fail('Bad fraction');
        while (i < n && text[i] >= '0' && text[i] <= '9') i++;
        decimals = i - fs;
      }
      if (text[i] === 'e' || text[i] === 'E') {
        float = true;
        i++;
        if (text[i] === '+' || text[i] === '-') i++;
        if (!(text[i] >= '0' && text[i] <= '9')) fail('Bad exponent');
        while (i < n && text[i] >= '0' && text[i] <= '9') i++;
      }
      const raw = text.slice(s, i);
      return { key, type: 'number', raw, value: Number(raw), float, decimals, start: s, end: i, path };
    }
    fail('Unexpected character "' + c + '"');
  }
  const root = value(null, []);
  ws();
  if (i !== n) fail('Trailing data after JSON');
  return root;
}

/** Serialize a parsed tree back to indented JSON (for raw editing views). */
export function serialize(node, depth = 0) {
  if (node.type !== 'object') return node.raw;
  if (!node.children.length) return '{}';
  const pad = '  '.repeat(depth + 1);
  const end = '  '.repeat(depth);
  return '{\n' + node.children
    .map(c => pad + JSON.stringify(c.key) + ': ' + serialize(c, depth + 1))
    .join(',\n') + '\n' + end + '}';
}

/**
 * Open a settings ASAV block. Returns { block, json, doc } where json is the
 * payload text and doc the parsed SettingsDocument.
 */
export function openSettings(data) {
  if (!isAsav(data)) throw new Error('Not an ASAV block.');
  const block = parseAsav(data);
  if (block.kind !== 2) throw new Error('Not a settings block.');
  const json = new TextDecoder('utf-8').decode(block.payload);
  return { block, json, doc: new SettingsDocument(json) };
}

/**
 * Rebuild the data block for an edited settings payload: same length, the
 * ASAV payload is spliced in place and the 296-byte companion header is
 * re-signed.
 */
export function sealSettings(data, head, json) {
  const block = parseAsav(data);
  const bytes = new TextEncoder().encode(json);
  if (bytes.length !== block.payload.length) {
    throw new Error(`Settings payload is ${bytes.length} bytes but the block expects ${block.payload.length}.`);
  }
  const out = new Uint8Array(data);
  out.set(bytes, block.effectiveOffset);
  setU32(out, 352, asavKind2Checksum(out));
  const newHead = signSettingsHeader(head, out);
  return { data: out, head: newHead };
}

// The 0x170 ASAV header checksum (see story.js — same algorithm, all kinds).
function asavKind2Checksum(data) {
  const h = new Uint8Array(data.subarray(0, 0x170));
  h.fill(0, 352, 356);
  let r = 0x4bf672ed >>> 0;
  for (const v of h) {
    r = (r + (v < 128 ? v : v - 256)) >>> 0;
    r = (r + (r << 10)) >>> 0;
    r = (r ^ (r >>> 6)) >>> 0;
  }
  r = (r + (r << 3)) >>> 0;
  r = (r ^ (r >>> 11)) >>> 0;
  return (r + (r << 15)) >>> 0;
}

/** Recompute both hashes of the 296-byte companion header. */
export function signSettingsHeader(head, data) {
  const out = new Uint8Array(head);
  setU32(out, 8, dataHash(data));
  setU32(out, 12, headerHash(out));
  return out;
}

/**
 * Pad or trim whitespace so a hand-edited JSON text matches the original
 * payload length. Insertions go after colons (kept readable); removals come
 * from the longest indentation runs, never below one separator character.
 */
export function balanceJsonLength(text, target) {
  JSON.parse(text); // must be valid before we bother
  let diff = text.length - target.length;
  if (diff === 0) return text;
  if (diff < 0) {
    // Insert -diff spaces: after the last colon of each line, top-up style.
    let out = text;
    const need = -diff;
    let added = 0;
    const newlineRuns = [...out.matchAll(/\n(\t+ )/g)].sort((a, b) => b[1].length - a[1].length);
    const spots = newlineRuns.map(m => m.index + 1 + m[1].length - 1);
    if (spots.length) {
      const per = Math.ceil(need / spots.length);
      const parts = [];
      let at = 0;
      for (const s of spots) {
        parts.push(out.slice(at, s), ' '.repeat(Math.min(per, need - added)));
        added += Math.min(per, need - added);
        at = s;
      }
      parts.push(out.slice(at));
      out = parts.join('');
    }
    if (added < need) out = out.replace(/\{/, '{' + ' '.repeat(need - added));
    if (out.length !== target) throw new Error('Could not balance the JSON length.');
    return out;
  }
  // Too long: shave whitespace from indentation runs.
  const doc = new SettingsDocument(text);
  const runs = doc.whitespaceRuns().sort((a, b) => (b.end - b.start) - (a.end - a.start));
  const cuts = [];
  let have = diff;
  for (const r of runs) {
    if (have <= 0) break;
    const capacity = r.end - r.start - 1;
    if (capacity <= 0) continue;
    const take = Math.min(capacity, have);
    cuts.push({ start: r.start, end: r.start + take });
    have -= take;
  }
  if (have > 0) throw new Error('Not enough padding whitespace to shorten the JSON.');
  const parts = [];
  let at = 0;
  for (const c of cuts.sort((a, b) => a.start - b.start)) {
    parts.push(text.slice(at, c.start));
    at = c.end;
  }
  parts.push(text.slice(at));
  return parts.join('');
}
