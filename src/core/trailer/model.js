// The outer arithmetic model: a bounded evaluator for the ten trailer
// procedures of the title image. It executes the procedures' instruction
// listings in pure JS (BigInt registers, a small flat memory, the op tables
// as call helpers) — no native code is executed.
//
// The instruction listing is the static `core/data/trailer-program.json`.
// Static data references resolve through the extracted spans provided by
// core/tables.js (readStatic), so nothing reads the game executable.

import { tokenFields } from './encoded-ops.js';

const MASK64 = (1n << 64n) - 1n;
const BASE = 0x140000000n;
const MEMORY_SIZE = 0x400000;
const HEAP_START = 0x10000;
const HEAP_LIMIT = 0x100000;
const STEP_BUDGET = 1000000;
const MAX_CALL_DEPTH = 20;

// The procedures the model may enter, by RVA.
const PROCEDURES = new Set(
  [0x560ddf0, 0x560db40, 0x560df50, 0x560e140, 0x560e6c0, 0x560ec40,
   0x560eef0, 0x560f1a0, 0x560f320, 0x5613250].map(n => (BASE + BigInt(n)).toString())
);

// Lookup helpers inside the procedures that the model short-circuits into
// the op-table implementations.
const HELPER_BINARY = 0x5604380;
const HELPER_WORD = 0x5604460;
const HELPER_SHIFTED = 0x5604580;
const HELPER_NOOPS = [0x55ea040, 0x5647140];

// Standard x86-64 sub-register names, each pointing at its 64-bit parent.
const GPR_ALIASES = [
  ['rax', 'eax', 'ax', 'al'],
  ['rbx', 'ebx', 'bx', 'bl'],
  ['rcx', 'ecx', 'cx', 'cl'],
  ['rdx', 'edx', 'dx', 'dl'],
  ['rsi', 'esi', 'si', 'sil'],
  ['rdi', 'edi', 'di', 'dil'],
  ['rbp', 'ebp', 'bp', 'bpl'],
  ['rsp', 'esp', 'sp', 'spl']
];

function makeRegisterAliases() {
  const aliases = {};
  for (const names of GPR_ALIASES) {
    const [full] = names;
    for (const [name, bits] of [[names[0], 64], [names[1], 32], [names[2], 16], [names[3], 8]]) {
      aliases[name] = { full, bits };
    }
  }
  for (let i = 8; i < 16; i++) {
    for (const [suffix, bits] of [['', 64], ['d', 32], ['w', 16], ['b', 8]]) {
      aliases[`r${i}${suffix}`] = { full: `r${i}`, bits };
    }
  }
  return aliases;
}

/** Turn the static program JSON (string addresses) into model rows. */
export function loadProgram(rows) {
  return rows.map(r => ({
    at: BigInt(r.at),
    op: r.op,
    args: r.args,
    ripTarget: r.ripTarget === null || r.ripTarget === undefined ? null : BigInt(r.ripTarget)
  }));
}

export function makeModel(tables, programRows, readStatic) {
  const program = new Map();
  for (const row of programRows) program.set(row.at.toString(), row);
  const ordered = [...program.values()].sort((a, b) => (a.at < b.at ? -1 : 1));
  const next = new Map();
  for (let i = 0; i < ordered.length - 1; i++) next.set(ordered[i].at.toString(), ordered[i + 1].at);

  const memory = new Uint8Array(MEMORY_SIZE);
  const regs = new Map();
  const vectors = new Map();
  const aliases = makeRegisterAliases();
  const comparison = { zero: false, unsignedLess: false, signedLess: false };
  let heap = HEAP_START;
  let steps = 0;
  let lookupCalls = 0;

  const reg = name => {
    const a = aliases[name];
    if (!a) throw new Error(`Unsupported register ${name}.`);
    return (regs.get(a.full) || 0n) & ((1n << BigInt(a.bits)) - 1n);
  };
  const setReg = (name, value) => {
    const a = aliases[name];
    if (!a) throw new Error(`Unsupported register ${name}.`);
    const mask = (1n << BigInt(a.bits)) - 1n;
    value &= mask;
    regs.set(a.full, a.bits >= 32 ? value : ((regs.get(a.full) || 0n) & (MASK64 ^ mask)) | value);
  };

  function address(arg, row) {
    const m = arg.match(/\[([^\]]+)\]/);
    if (!m) throw new Error('Expected a bounded address operand.');
    if (m[1].includes('rip')) {
      if (row.ripTarget === null) throw new Error('Unresolved static reference.');
      return row.ripTarget;
    }
    let result = 0n;
    for (const term of m[1].replace(/-/g, '+-').split('+').filter(Boolean)) {
      const sign = term[0] === '-' ? -1n : 1n;
      let product = 1n;
      for (const factor of term.replace(/^-/, '').split('*')) {
        product *= aliases[factor] ? reg(factor) : BigInt(factor);
      }
      result += sign * product;
    }
    return result & MASK64;
  }

  function readBytes(at, n) {
    if (at >= BASE) {
      return readStatic(Number(at - BASE), n);
    }
    const off = Number(at);
    if (!Number.isSafeInteger(off) || off < 0 || off + n > memory.length) {
      throw new Error('Read outside model memory.');
    }
    return memory.subarray(off, off + n);
  }

  function writeBytes(at, bytes) {
    const off = Number(at);
    if (at >= BASE || !Number.isSafeInteger(off) || off < 0 || off + bytes.length > memory.length) {
      throw new Error('Write outside model memory.');
    }
    memory.set(bytes, off);
  }

  function width(arg) {
    if (aliases[arg]) return aliases[arg].bits;
    const m = arg.match(/^(BYTE|WORD|DWORD|QWORD|XMMWORD|YMMWORD) PTR/);
    if (!m) throw new Error('Missing operand width for ' + arg);
    return { BYTE: 8, WORD: 16, DWORD: 32, QWORD: 64, XMMWORD: 128, YMMWORD: 256 }[m[1]];
  }

  function read(arg, row, bits) {
    if (aliases[arg]) return reg(arg);
    if (arg.includes('[')) {
      const bytes = readBytes(address(arg, row), (bits || width(arg)) / 8);
      let value = 0n;
      for (let i = bytes.length - 1; i >= 0; i--) value = (value << 8n) | BigInt(bytes[i]);
      return value;
    }
    return BigInt(arg);
  }

  function write(arg, value, row) {
    if (aliases[arg]) return setReg(arg, value);
    const n = width(arg) / 8;
    const bytes = new Uint8Array(n);
    let v = value & ((1n << BigInt(n * 8)) - 1n);
    for (let i = 0; i < n; i++) { bytes[i] = Number(v & 255n); v >>= 8n; }
    writeBytes(address(arg, row), bytes);
  }

  function vec(arg, row, n) {
    if (/^[xy]mm\d+$/.test(arg)) {
      const v = vectors.get(arg.replace('ymm', 'xmm')) || new Uint8Array(32);
      return v.slice(0, n);
    }
    return readBytes(address(arg, row), n).slice(0, n);
  }

  function putVec(arg, row, value) {
    if (/^[xy]mm\d+$/.test(arg)) {
      const b = new Uint8Array(32);
      b.set(value.subarray(0, Math.min(32, value.length)));
      vectors.set(arg.replace('ymm', 'xmm'), b);
    } else {
      writeBytes(address(arg, row), value);
    }
  }

  function compare(a, b, bits) {
    const mask = (1n << BigInt(bits)) - 1n;
    a &= mask;
    b &= mask;
    const signed = v => (v & (1n << BigInt(bits - 1)) ? v - (1n << BigInt(bits)) : v);
    comparison.zero = a === b;
    comparison.unsignedLess = a < b;
    comparison.signedLess = signed(a) < signed(b);
  }

  const push = v => {
    setReg('rsp', reg('rsp') - 8n);
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, v & MASK64, true);
    writeBytes(reg('rsp'), b);
  };
  const pop = () => {
    const bytes = readBytes(reg('rsp'), 8);
    const v = new DataView(bytes.buffer, bytes.byteOffset, 8).getBigUint64(0, true);
    setReg('rsp', reg('rsp') + 8n);
    return v;
  };

  // Short-circuit the lookup helpers into the op-table implementations.
  function invokeHelper(target) {
    const rva = Number(target - BASE);
    if (HELPER_NOOPS.includes(rva)) return true;
    if (![HELPER_BINARY, HELPER_WORD, HELPER_SHIFTED].includes(rva)) return false;
    const token = reg('rcx');
    const a = reg('rdx');
    const b = reg('r8');
    const out = reg(rva === HELPER_WORD ? 'r8' : 'r9');
    const f = tokenFields(token);
    const need = f.prefix + f.count + f.tail + 4;
    const outSize = f.count + f.tail;
    // Views (not copies) preserve the in-place aliasing the helpers rely on.
    const av = readBytes(a, need);
    const bv = rva === HELPER_WORD ? null : readBytes(b, need);
    const ov = readBytes(out, outSize);
    if (out >= BASE) throw new Error('Static helper output rejected.');
    if (rva === HELPER_BINARY) tables.ops.binary(token, av, bv, ov);
    else if (rva === HELPER_SHIFTED) tables.ops.shifted(token, av, bv, ov);
    else tables.ops.unaryWord(token, av, ov);
    lookupCalls++;
    return true;
  }

  function run(entry, depth = 0) {
    if (depth > MAX_CALL_DEPTH || !PROCEDURES.has(entry.toString())) {
      throw new Error('Procedure outside the model allowlist.');
    }
    let pc = entry;
    for (;;) {
      if (++steps > STEP_BUDGET) throw new Error('Arithmetic model step budget exceeded.');
      const row = program.get(pc.toString());
      if (!row) throw new Error('Missing model instruction at ' + pc.toString(16) + '.');
      const [a, b, c] = row.args;
      const op = row.op;
      let jump = null;
      if (op === 'push') push(read(a, row));
      else if (op === 'pop') write(a, pop(), row);
      else if (op === 'ret') { pop(); return; }
      else if (op === 'lea') write(a, address(b, row), row);
      else if (op === 'mov' || op === 'movabs' || op === 'movzx') write(a, read(b, row), row);
      else if (op === 'movsxd') write(a, BigInt.asIntN(32, read(b, row)), row);
      else if (op === 'vmovups' || op === 'vmovdqu' || op === 'vmovsd') {
        const n = op === 'vmovsd' ? 8 : (a.includes('ymm') || b.includes('ymm') ||
          a.includes('YMMWORD') || b.includes('YMMWORD') ? 32 : 16);
        putVec(a, row, vec(b, row, n));
      } else if (op === 'vpxor') {
        const n = a.includes('ymm') ? 32 : 16;
        const x = vec(b, row, n), y = vec(c, row, n);
        for (let i = 0; i < n; i++) x[i] ^= y[i];
        putVec(a, row, x);
      } else if (op === 'add' || op === 'sub' || op === 'xor' || op === 'and' ||
                 op === 'or' || op === 'inc' || op === 'dec') {
        const x = read(a, row);
        const y = b === undefined ? 1n : read(b, row);
        let v;
        if (op === 'add' || op === 'inc') v = x + y;
        else if (op === 'sub' || op === 'dec') v = x - y;
        else if (op === 'xor') v = x ^ y;
        else if (op === 'and') v = x & y;
        else v = x | y;
        write(a, v, row);
        compare(v, 0n, width(a));
      } else if (op === 'imul') write(a, read(b, row) * read(c, row), row);
      else if (op === 'cmp') compare(read(a, row), read(b, row), width(a));
      else if (op === 'test') compare(read(a, row) & read(b, row), 0n, width(a));
      else if (op === 'call') {
        const target = BigInt(a);
        if (!invokeHelper(target)) {
          push(next.get(pc.toString()));
          run(target, depth + 1);
        }
      } else if (op === 'jmp') jump = BigInt(a);
      else if (['je', 'jz', 'jne', 'jnz', 'jb', 'jae', 'ja', 'jbe', 'jl', 'jge'].includes(op)) {
        const take = {
          je: comparison.zero, jz: comparison.zero,
          jne: !comparison.zero, jnz: !comparison.zero,
          jb: comparison.unsignedLess, jae: !comparison.unsignedLess,
          ja: !comparison.zero && !comparison.unsignedLess,
          jbe: comparison.zero || comparison.unsignedLess,
          jl: comparison.signedLess, jge: !comparison.signedLess
        }[op];
        if (take) jump = BigInt(a);
      } else if (op === 'nop' || op === 'data16' || op === 'cs' || op === 'vzeroupper') {
        // no-ops
      } else {
        throw new Error('Unsupported model operation ' + op + '.');
      }
      pc = jump === null ? next.get(pc.toString()) : jump;
      if (pc === undefined) throw new Error('Missing model continuation.');
    }
  }

  function alloc(bytes) {
    if (typeof bytes === 'number') bytes = new Uint8Array(bytes);
    const at = heap;
    heap += bytes.length + 64;
    if (heap >= HEAP_LIMIT) throw new Error('Model heap exhausted.');
    writeBytes(BigInt(at), bytes);
    return BigInt(at);
  }

  function call(rva, args, stackArgs = []) {
    setReg('rsp', 0x3f0000n);
    for (let i = 0; i < args.length; i++) setReg(['rcx', 'rdx', 'r8', 'r9'][i], args[i]);
    for (let i = 0; i < stackArgs.length; i++) {
      const b = new Uint8Array(8);
      new DataView(b.buffer).setBigUint64(0, BigInt(stackArgs[i]), true);
      writeBytes(reg('rsp') + 0x20n + BigInt(i * 8), b);
    }
    push(0n);
    run(BASE + BigInt(rva));
  }

  return {
    alloc,
    call,
    read: (at, n) => readBytes(at, n).slice(0, n),
    metadata: () => ({ steps, lookupCalls })
  };
}
