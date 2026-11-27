// SPDX-License-Identifier: Apache-2.0
// A JSON parser that remembers where every value lives in the source text.
//
// The GTA VI settings payload has to keep its exact byte length: the ASAV
// header stores the payload size, the container header stores the file size
// and the sibling "Save Game Header" block stores the size of the block it
// describes. Changing the length of the payload would require rewriting that
// bookkeeping, and the game may also validate those fields. Keeping the byte
// length identical is the only edit that stays structurally honest, so the
// editor patches the original text in place instead of re-serialising it.
(function (GTA) {
  'use strict';

  const WHITESPACE = new Set([' ', '\t', '\n', '\r']);

  function isWordChar(ch) {
    return /[A-Za-z0-9_]/.test(ch);
  }

  // A JSON pointer style path made of raw object keys / array indices.
  function pathKey(path) {
    return path.map(part => String(part)).join('\u0000');
  }

  function pathPointer(path) {
    if (!path.length) return '';
    return '/' + path.map(part => String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
  }

  function pointerPath(pointer) {
    if (!pointer) return [];
    return pointer.split('/').slice(1).map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'));
  }

  /**
   * Parse JSON and collect the source span of every value.
   * Returns { value, nodes: Map<pathKey, node> }.
   */
  function parseWithSpans(text) {
    const source = String(text);
    let at = 0;

    const nodes = new Map();

    function fail(message) {
      const error = new Error(message + ' at offset ' + at + '.');
      error.code = 'GTA_JSON_INVALID';
      throw error;
    }

    function skipWhitespace() {
      while (at < source.length && WHITESPACE.has(source[at])) at++;
    }

    function readString() {
      const start = at;
      if (source[at] !== '"') fail('Expected a string');
      at++;
      let value = '';
      while (at < source.length) {
        const ch = source[at];
        if (ch === '"') {
          at++;
          return { value, start, end: at };
        }
        if (ch === '\\') {
          at++;
          const escape = source[at];
          if (escape === 'u') {
            const code = source.substr(at + 1, 4);
            if (!/^[0-9a-fA-F]{4}$/.test(code)) fail('Invalid unicode escape');
            value += String.fromCharCode(parseInt(code, 16));
            at += 5;
            continue;
          }
          const map = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
          if (!(escape in map)) fail('Invalid escape sequence');
          value += map[escape];
          at++;
          continue;
        }
        value += ch;
        at++;
      }
      fail('Unterminated string');
    }

    function readNumber() {
      const start = at;
      if (source[at] === '-') at++;
      while (at < source.length && source[at] >= '0' && source[at] <= '9') at++;
      if (source[at] === '.') {
        at++;
        while (at < source.length && source[at] >= '0' && source[at] <= '9') at++;
      }
      if (source[at] === 'e' || source[at] === 'E') {
        at++;
        if (source[at] === '+' || source[at] === '-') at++;
        while (at < source.length && source[at] >= '0' && source[at] <= '9') at++;
      }
      const token = source.slice(start, at);
      const value = Number(token);
      if (!Number.isFinite(value)) fail('Invalid number');
      return { value, start, end: at };
    }

    function readLiteral() {
      const start = at;
      for (const literal of ['true', 'false', 'null']) {
        if (source.startsWith(literal, at)) {
          at += literal.length;
          return { value: literal === 'null' ? null : literal === 'true', start, end: at };
        }
      }
      fail('Unexpected token');
    }

    function readValue(path) {
      skipWhitespace();
      const start = at;
      let value;
      if (source[at] === '{') {
        at++;
        const object = {};
        skipWhitespace();
        if (source[at] === '}') {
          at++;
        } else {
          for (;;) {
            skipWhitespace();
            const key = readString();
            skipWhitespace();
            if (source[at] !== ':') fail('Expected a colon');
            at++;
            const child = readValue(path.concat([key.value]));
            object[key.value] = child.value;
            skipWhitespace();
            if (source[at] === ',') {
              at++;
              continue;
            }
            if (source[at] === '}') {
              at++;
              break;
            }
            fail('Expected a comma or a closing brace');
          }
        }
        value = object;
      } else if (source[at] === '[') {
        at++;
        const array = [];
        skipWhitespace();
        if (source[at] === ']') {
          at++;
        } else {
          for (;;) {
            const child = readValue(path.concat([array.length]));
            array.push(child.value);
            skipWhitespace();
            if (source[at] === ',') {
              at++;
              continue;
            }
            if (source[at] === ']') {
              at++;
              break;
            }
            fail('Expected a comma or a closing bracket');
          }
        }
        value = array;
      } else if (source[at] === '"') {
        value = readString().value;
      } else if (source[at] === '-' || (source[at] >= '0' && source[at] <= '9')) {
        value = readNumber().value;
      } else {
        value = readLiteral().value;
      }
      const node = { path, pointer: pathPointer(path), start, end: at, value };
      nodes.set(pathKey(path), node);
      return node;
    }

    const root = readValue([]);
    skipWhitespace();
    if (at !== source.length) fail('Unexpected trailing content');
    return { value: root.value, nodes };
  }

  /**
   * Render a value as JSON source text. Object keys keep their original order
   * because edits never add or remove keys.
   */
  function formatValue(value) {
    if (value === null) return 'null';
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new Error('Numbers must be finite.');
      return Number.isInteger(value) ? String(value) : String(value);
    }
    if (typeof value === 'string') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(formatValue).join(',') + ']';
    if (value && typeof value === 'object') {
      const parts = [];
      for (const [key, child] of Object.entries(value)) parts.push(JSON.stringify(key) + ':' + formatValue(child));
      return '{' + parts.join(',') + '}';
    }
    throw new Error('Unsupported value type.');
  }

  /**
   * Locate whitespace runs that sit outside string literals. Whitespace is not
   * significant in JSON, so these runs are the only safe place to reclaim bytes
   * when a replacement value needs to grow.
   */
  function findWhitespaceRuns(text) {
    const runs = [];
    let at = 0;
    let runStart = -1;
    while (at < text.length) {
      const ch = text[at];
      if (ch === '"') {
        if (runStart >= 0) {
          runs.push({ start: runStart, end: at });
          runStart = -1;
        }
        at++;
        while (at < text.length) {
          if (text[at] === '\\') {
            at += 2;
            continue;
          }
          if (text[at] === '"') {
            at++;
            break;
          }
          at++;
        }
        continue;
      }
      if (WHITESPACE.has(ch)) {
        if (runStart < 0) runStart = at;
        at++;
        continue;
      }
      if (runStart >= 0) {
        runs.push({ start: runStart, end: at });
        runStart = -1;
      }
      at++;
    }
    if (runStart >= 0) runs.push({ start: runStart, end: text.length });
    return runs;
  }

  // A whitespace run may only be removed entirely when doing so cannot merge
  // two tokens into a different token.
  function runIsRemovable(text, run) {
    const before = text[run.start - 1];
    const after = text[run.end];
    if (before === undefined || after === undefined) return true;
    if (isWordChar(before) && isWordChar(after)) return false;
    if (isWordChar(before) && after === '.') return false;
    if (before === '.' && isWordChar(after)) return false;
    if (before === '-' && isWordChar(after)) return false;
    return true;
  }

  /**
   * Apply value edits to the original JSON text while keeping the byte length
   * identical.
   *
   * edits: [{ pointer: '/$0x00ba555f', value: 1 }]
   *
   * Returns { text, changes } where changes describes every applied edit.
   */
  function applyEdits(text, edits) {
    const source = String(text);
    if (!edits.length) return { text: source, changes: [] };

    const { nodes } = parseWithSpans(source);
    const resolved = [];
    for (const edit of edits) {
      const pointer = edit.pointer !== undefined ? edit.pointer : pathPointer(edit.path || []);
      const node = nodes.get(pathKey(pointerPath(pointer)));
      if (!node) {
        const error = new Error('No value at ' + pointer + '.');
        error.code = 'GTA_JSON_PATH_MISSING';
        throw error;
      }
      if (node.value !== null && typeof node.value === 'object') {
        const error = new Error(pointer + ' holds a group. Edit the values inside it.');
        error.code = 'GTA_JSON_PATH_GROUP';
        throw error;
      }
      let replacement;
      try {
        replacement = formatValue(edit.value);
      } catch (cause) {
        const error = new Error(pointer + ': ' + cause.message);
        error.code = 'GTA_JSON_VALUE_INVALID';
        throw error;
      }
      if (node.value === edit.value && replacement.length === node.end - node.start) continue;
      resolved.push({ pointer, node, replacement, original: node.value });
    }
    if (!resolved.length) return { text: source, changes: [] };

    // Work out how many extra bytes the replacements need.
    let needed = 0;
    for (const item of resolved) needed += item.replacement.length - (item.node.end - item.node.start);
    if (needed > 0) {
      const runs = findWhitespaceRuns(source);
      // Prefer shrinking long runs first so the file keeps its shape as long
      // as possible, then remove short runs entirely.
      const shrinkable = runs
        .map(run => ({ run, removable: runIsRemovable(source, run) }))
        .sort((a, b) => (b.run.end - b.run.start) - (a.run.end - a.run.start));
      let reclaimed = 0;
      const take = [];
      for (const entry of shrinkable) {
        if (reclaimed >= needed) break;
        const length = entry.run.end - entry.run.start;
        if (length > 1) {
          const give = Math.min(length - 1, needed - reclaimed);
          take.push({ start: entry.run.start, count: give });
          reclaimed += give;
        }
      }
      if (reclaimed < needed) {
        for (const entry of shrinkable) {
          if (reclaimed >= needed) break;
          if (!entry.removable) continue;
          const length = entry.run.end - entry.run.start;
          if (length === 0) continue;
          const give = Math.min(length, needed - reclaimed);
          take.push({ start: entry.run.start, count: give });
          reclaimed += give;
        }
      }
      if (reclaimed < needed) {
        const error = new Error(
          'This change needs ' + needed + ' more bytes but the file only has ' +
          reclaimed + ' bytes of removable whitespace. Use a shorter value.'
        );
        error.code = 'GTA_JSON_NO_ROOM';
        throw error;
      }
      // Rewrite: apply replacements and whitespace removals together.
      const operations = [];
      for (const item of resolved) {
        operations.push({ start: item.node.start, end: item.node.end, text: item.replacement });
      }
      for (const cut of take) {
        operations.push({ start: cut.start, end: cut.start + cut.count, text: '' });
      }
      operations.sort((a, b) => a.start - b.start);
      let out = '';
      let cursor = 0;
      for (const op of operations) {
        if (op.start < cursor) {
          const error = new Error('Overlapping edits are not supported.');
          error.code = 'GTA_JSON_OVERLAP';
          throw error;
        }
        out += source.slice(cursor, op.start) + op.text;
        cursor = op.end;
      }
      out += source.slice(cursor);
      const changes = resolved.map(item => ({
        pointer: item.pointer,
        before: item.original,
        after: item.replacement
      }));
      return { text: out, changes };
    }

    // The replacements shrank or stayed the same: pad each one back to the
    // original length with insignificant trailing whitespace.
    const operations = resolved.map(item => ({
      start: item.node.start,
      end: item.node.end,
      text: item.replacement + ' '.repeat((item.node.end - item.node.start) - item.replacement.length)
    }));
    operations.sort((a, b) => a.start - b.start);
    let out = '';
    let cursor = 0;
    for (const op of operations) {
      out += source.slice(cursor, op.start) + op.text;
      cursor = op.end;
    }
    out += source.slice(cursor);
    const changes = resolved.map(item => ({
      pointer: item.pointer,
      before: item.original,
      after: item.replacement
    }));
    return { text: out, changes };
  }

  GTA.jsonSource = {
    parseWithSpans,
    formatValue,
    applyEdits,
    pathPointer,
    pointerPath,
    pathKey,
    findWhitespaceRuns
  };
})(window.GTA);
