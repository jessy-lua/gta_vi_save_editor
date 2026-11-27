// SPDX-License-Identifier: Apache-2.0
// Mechanical replay of the story codec pipeline of the executable, checked
// against the live state captured in the debugger.
//
//   node tools/trace-check.mjs
//
// The pipeline is a transcription of sub_14560A710 (unpack), sub_1456046B0 /
// sub_1456048C0 (lane folds), sub_145604380 / sub_145604580 / sub_145604460
// (fold, gather and pack) and sub_14560A4B0 (writer). The five lookup tables
// are dumped from the live image into work/live-*.bin; the file copies of the
// byte table and the word table are not usable because the game fills them at
// load time. The anchors are the live packed arrays and the rows window.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webapp = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const work = path.join(webapp, 'work');
const read = name => fs.readFileSync(path.join(work, name));

// Tables of the running image, at module base + RVA; dumped live by the
// debugger. BT has 16 seeded entries in the file and a full table in memory;
// WT16 has only padding in the file and is computed at load time.
const tableSet = process.env.TABLES === '2' ? 'live2' : 'live';
const BT = read(tableSet + '-bt.bin');
const WT = read(tableSet + '-wt.bin');
const ROT = read(tableSet + '-rot.bin');
const TAB = read(tableSet + '-tab.bin');
const wt16Bytes = read(tableSet + '-wt16.bin');
const WT16 = new Uint16Array(Math.floor(wt16Bytes.length / 2));
for (let i = 0; i < WT16.length; i++) WT16[i] = wt16Bytes.readUInt16LE(2 * i);
// The nibble table of sub_145604AD0 lives in .rdata (file offset = RVA - 0x1200)
// and is static, so the DLL file copy is enough.
const DLL = fs.readFileSync('D:/Games/game_scarlett/_cache/images/victory-image-b99f876b74d4a77f.dll');
const NIB = DLL.subarray(0x5FBBF80 - 0x1200, 0x5FBBF80 - 0x1200 + 64);

// The packed constant of a helper call: weight offset, two fold counts, tail.
function fields(h) {
  return {
    w: h % 0x400000,
    c0: Math.floor(h / 0x400000) % 0x4000,
    c1: Math.floor(h / 0x1000000000) % 0x4000,
    tail: Math.floor(h / 0x4000000000000),
  };
}

// sub_145604380: (state & 0xF8) ^ a[i] ^ ((b[i] ^ (8 * weight[i])) << 8).
function foldBytesInto(h, a, ao, b, bo, dest, doff) {
  const f = fields(h);
  let acc = 0;
  for (let i = 0; i < f.c1; i++) {
    const hi = (b[bo + i] ^ (8 * WT[f.w + i])) << 8;
    acc = BT[(acc & 0xF8) ^ a[ao + i] ^ hi];
    dest[doff + i] = acc & 7;
  }
  for (let j = 0; j < f.tail; j++) {
    const k = f.c1 + j;
    const hi = (b[bo + k] ^ (8 * WT[f.w + k])) << 8;
    acc = BT[(acc & 0xF8) ^ hi];
    dest[doff + k] = acc & 7;
  }
  return acc;
}
function foldBytes(h, a, ao, b, bo) {
  const f = fields(h);
  const out = new Uint8Array(f.c1 + f.tail);
  foldBytesInto(h, a, ao, b, bo, out, 0);
  return out;
}

// sub_145604580: two fold stages, then a weight-only tail.
function foldTailInto(h, a, ao, b, bo, dest, doff) {
  const f = fields(h);
  let acc = 0;
  for (let i = 0; i < f.c0; i++) {
    const hi = (b[bo + i] ^ (8 * WT[f.w + i])) << 8;
    acc = BT[(acc & 0xF8) ^ a[ao + i] ^ hi];
  }
  for (let j = 0; j < f.c1; j++) {
    const k = f.c0 + j;
    const hi = (b[bo + k] ^ (8 * WT[f.w + k])) << 8;
    acc = BT[(acc & 0xF8) ^ a[ao + k] ^ hi];
    dest[doff + j] = acc & 7;
  }
  for (let j = 0; j < f.tail; j++) {
    acc = BT[(acc & 0xF8) ^ (WT[f.w + f.c0 + f.c1 + j] << 11)];
    dest[doff + f.c1 + j] = acc & 7;
  }
  return acc;
}
function foldTail(h, a, ao, b, bo) {
  const f = fields(h);
  const out = new Uint8Array(f.c1 + f.tail);
  let acc = 0;
  for (let i = 0; i < f.c0; i++) {
    const hi = (b[bo + i] ^ (8 * WT[f.w + i])) << 8;
    acc = BT[(acc & 0xF8) ^ a[ao + i] ^ hi];
  }
  for (let j = 0; j < f.c1; j++) {
    const k = f.c0 + j;
    const hi = (b[bo + k] ^ (8 * WT[f.w + k])) << 8;
    acc = BT[(acc & 0xF8) ^ a[ao + k] ^ hi];
    out[j] = acc & 7;
  }
  for (let j = 0; j < f.tail; j++) {
    acc = BT[(acc & 0xF8) ^ (WT[f.w + f.c0 + f.c1 + j] << 11)];
    out[f.c1 + j] = acc & 7;
  }
  return out;
}

// sub_145604460: the same folds over the word table, writing low bits.
function packWords(h, a, ao) {
  const f = fields(h);
  const out = new Uint8Array(f.c1 + f.tail);
  let acc = 0;
  for (let i = 0; i < f.c0; i++) {
    const idx = (acc & 0xFF8) ^ a[ao + i] ^ (WT[f.w + i] << 12);
    acc = WT16[idx];
  }
  for (let j = 0; j < f.c1; j++) {
    const idx = (acc & 0xFF8) ^ a[ao + f.c0 + j] ^ (WT[f.w + f.c0 + j] << 12);
    acc = WT16[idx];
    out[j] = acc & 7;
  }
  for (let j = 0; j < f.tail; j++) {
    const idx = acc ^ a[ao + 2 + j] ^ (WT[f.w + f.c0 + f.c1 + j] << 12);
    acc = WT16[idx];
    out[f.c1 + j] = acc & 7;
  }
  return out;
}

// sub_145604AD0: one 18-byte node block to eight nibbles, packed into a word.
// The nibbles are the hex digits of hashes and numbers in the decoded JSON.
function decodeNibbles(node) {
  const v14 = foldBytes(0x12000002E3D, node, 0, node, 0);
  const v13 = packWords(0xC00F000C01A08, v14, 0);
  const v11 = new Uint8Array(4);
  const v12 = new Uint8Array(4);
  let out = 0;
  let v5 = 32;
  for (let v3 = 0; v3 < 8; v3++) {
    foldBytesInto(0x4000001062, v13, 0, v13, 0, v11, 0);
    if (v5 > 4) v13.set(foldTail(0x801000080491C, v13, 0, v13, 0).subarray(0, 18));
    foldBytesInto(0x40000061A3, v11, 0, v11, 0, v12, 0);
    const v6 = NIB[v12[2] ^ (8 * v12[3])];
    let v7 = v6 & 0xF;
    const v8 = v6 >> 4;
    if ((v3 & 1) !== 0) v7 = v8;
    let v9;
    if (v5 >= 4) { v5 -= 4; v9 = v7; }
    else { v9 = v7 & ((1 << v5) - 1); v5 = 0; }
    out = (out | (v9 << (4 * v3))) >>> 0;
  }
  return out;
}

// The call constants of the executable, verbatim.
const C = {
  laneFirst: 0x60000015D1, laneStep: 0x6000004D50, laneGather: 0x42000005F8E,
  otherFirst: 0x60000049EA, otherStep: 0x60000007E3, otherGather: 0x42000006A5B,
  combine: 0x4200000017F, pack: 0xC03F000C048C5,
  wrInit: 0x42000005865, wrRot: 0x1003E001004FB9, wrWeight: 0x42000004FFF,
  wrCopy: 0x42000004930, wrMerge: 0x42000002DD7, wrTail: 0x42000006144,
  wrShift: 0x42000003901, wrLast: 0x420000000B8,
};

// sub_1456046B0 / sub_1456048C0: sixteen groups of six symbols fold into
// stack slots. The first group is copied whole (int + int16); the remaining
// ones are copied as a single int, dropping their first two bytes. The gather
// therefore reads 6 + 15 * 4 = 66 bytes, matching its count of 0x42.
function foldLane(a, first, step, gather) {
  const joined = new Uint8Array(66);
  foldBytesInto(first, a, 0, a, 0, joined, 0);
  const group = new Uint8Array(6);
  for (let i = 1; i < 16; i++) {
    foldBytesInto(step, a, 6 * i, a, 6 * i, group, 0);
    joined.set(group.subarray(2), 6 + 4 * (i - 1));
  }
  const row = new Uint8Array(80);
  foldBytesInto(gather, joined, 0, joined, 0, row, 0);
  return row;
}

// sub_14560A710: unpack one chunk in reverse and fold both TAB rows. The first
// lane comes from the base row (v20), the second from the +0x300 row (v21).
function unpackChunk(bytes, size) {
  const first = new Uint8Array(96);
  const second = new Uint8Array(96);
  for (let i = size - 1; i >= 0; i--) {
    const b = bytes[i];
    const at = 6 * (size - 1 - i);
    for (let k = 0; k < 3; k++) {
      const a = TAB[3 * b + k];
      const c = TAB[0x300 + 3 * b + k];
      first[at + 2 * k] = a & 7;
      first[at + 2 * k + 1] = a >> 3;
      second[at + 2 * k] = c & 7;
      second[at + 2 * k + 1] = c >> 3;
    }
  }
  const laneA = foldLane(first, C.laneFirst, C.laneStep, C.laneGather);
  const laneB = foldLane(second, C.otherFirst, C.otherStep, C.otherGather);
  const combined = foldBytes(C.combine, laneA, 0, laneB, 0);
  return packWords(C.pack, combined, 0);
}

// sub_14560A4B0: write one packed chunk into the four-row window of the
// struct; every fourth row is appended to the decoded stream.
function makeWriter() {
  const st = { counter: 0, row: 0, rows: new Uint8Array(4 * 66), stream: [], packed: [], rowHeads: [] };
  function write(packed, count) {
    if (!count) return;
    st.packed.push(Buffer.from(packed).toString('hex'));
    st.rowHeads.push(Buffer.from(st.rows.subarray(0, 16)).toString('hex'));
    const packedHex = Buffer.from(packed).toString('hex');
    if (!st.capture && packedHex.startsWith(LIVE[0])) {
      st.capture = Buffer.from(st.rows).toString('hex');
      st.captureAt = st.counter;
    }
    const v5 = st.counter & 0xF;
    const v7 = 16 - v5;
    const dest = st.rows;
    const at = 66 * st.row;
    let constant = C.wrCopy;
    let a = packed;
    let b = packed;
    if (v5 !== 0) {
      let tmp = foldBytes(C.wrInit, packed, 0, packed, 0);
      for (let i = 0; i < v5; i++) tmp = foldTail(C.wrRot, tmp, 0, tmp, 0);
      const hi = ROT.subarray(66 * v7 - 66);
      const weights = foldBytes(C.wrWeight, dest.subarray(at), 0, hi, 0);
      constant = C.wrMerge;
      a = weights;
      b = tmp;
    }
    foldBytesInto(constant, a, 0, b, 0, dest, at);
    if (v7 <= count) {
      st.row += 1;
      if (st.row === 4) {
        st.stream.push(Buffer.from(st.rows).toString('hex'));
        st.row = 0;
      }
      if (count > v7) {
        let buf = foldBytes(C.wrTail, packed, 0, packed, 0);
        for (let j = 0; j < v7; j++) {
          const shuf = new Uint8Array(66);
          shuf[3] = 0x06;
          for (let k = 65; k >= 4; k -= 2) {
            shuf[k] = buf[k - 4] || 0;
            shuf[k - 1] = buf[k - 5] || 0;
          }
          foldBytesInto(C.wrShift, shuf, 0, shuf, 0, shuf, 0);
          buf = shuf.subarray(0, 66);
        }
        foldBytesInto(C.wrLast, buf, 0, buf, 0, dest, 66 * st.row);
      }
    }
    st.counter += count;
  }
  return { st, write };
}

function decode(payload) {
  const writer = makeWriter();
  for (let start = 0; start < payload.length; start += 16) {
    const chunk = payload.subarray(start, Math.min(start + 16, payload.length));
    writer.write(unpackChunk(chunk, chunk.length), chunk.length);
  }
  const stream = writer.st.stream.join('') + Buffer.from(writer.st.rows.subarray(0, 66 * writer.st.row)).toString('hex');
  return { stream, counter: writer.st.counter, writer: writer.st };
}

// The live capture: packed arrays at the writer entry and the final row
// window of the settings block.
const EXPECT = {
  counter: 295616,
  rows: '0504000601040403070605030404020500010302010400070601040501010602'
    + '0503010304020603070300000307070607000703050100030600040101070501'
    + '0603050406000402060001030606010603040102070102050307000207050304'
    + '0303000306070201010403060003020207060007050207010701050204060701',
};
const LIVE = [
  '02020603000604070202020002030206',
  '02020306040500030107020606030702',
];

const SAVE_PARENT = process.env.GTA_SAVE_ROOT
  || 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001';
function findSlot(parent) {
  if (!fs.existsSync(parent)) return parent;
  const names = fs.readdirSync(parent).filter(name => {
    const full = path.join(parent, name);
    return fs.statSync(full).isDirectory()
      && fs.readdirSync(full).some(entry => entry.startsWith('SARC'));
  });
  names.sort();
  return names.length ? path.join(parent, names[0]) : parent;
}
const ROOT = findSlot(SAVE_PARENT);
const OTHER_ROOT = fs.readdirSync(SAVE_PARENT)
  .map(name => path.join(SAVE_PARENT, name))
  .find(dir => fs.statSync(dir).isDirectory() && dir !== ROOT
    && fs.readdirSync(dir).some(entry => entry.startsWith('SARC0015')));
function containerFile(name, root = ROOT) {
  for (const container of fs.readdirSync(root).sort()) {
    if (!container.startsWith(name)) continue;
    const versions = fs.readdirSync(path.join(root, container)).sort();
    const dir = path.join(root, container, versions[versions.length - 1]);
    const head = fs.readFileSync(path.join(dir, '1'));
    const body = fs.readFileSync(path.join(dir, '0'));
    return Buffer.concat([head, body]);
  }
  return null;
}

// The live capture was taken while the game loaded the bigger story slot in
// the other save parent. The unpacker's byte count (295,616) is the data part
// of that container without the last padded chunk.
function dataFile(name, root) {
  for (const container of fs.readdirSync(root).sort()) {
    if (!container.startsWith(name)) continue;
    const versions = fs.readdirSync(path.join(root, container)).sort();
    const dir = path.join(root, container, versions[versions.length - 1]);
    return fs.readFileSync(path.join(dir, '0'));
  }
  return null;
}
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
const settings = dataFile('SARC0015', OTHER_ROOT);
const result = decode(settings);
const window = result.writer.capture || Buffer.from(result.writer.rows).toString('hex');
console.log('container   : ' + settings.length + ' bytes');
console.log('counter     : ' + result.counter + ' (expected ' + EXPECT.counter + ')');
console.log('window head : ' + window.slice(0, EXPECT.rows.length));
console.log('expected    : ' + EXPECT.rows);
console.log('window match: ' + window.startsWith(EXPECT.rows));
console.log('capture at  : ' + result.writer.captureAt);
console.log('expected offset in capture: ' + (window.indexOf(EXPECT.rows) / 2));
if (process.env.ROWTEST) {
  const w = makeWriter();
  w.st.counter = 295488;
  const fullForTest = fs.readFileSync(path.join(OTHER_ROOT, 'SARC0015~f3ad35e1a05a7da0/v15/0'));
  for (let at = 295488; at < 295552; at += 16) {
    const chunk = fullForTest.subarray(at, at + 16);
    w.write(unpackChunk(chunk, 16), 16);
  }
  const rows = Buffer.from(w.st.rows).toString('hex');
  console.log('rowtest head: ' + rows.slice(0, 64));
  console.log('rowtest want: ' + EXPECT.rows.slice(0, 64));
  console.log('rowtest match: ' + rows.startsWith(EXPECT.rows));
}
if (process.env.ROWSEARCH) {
  const want = EXPECT.rows.slice(0, 16);
  const hits = result.writer.rowHeads.map((h, i) => h.startsWith(want) ? i * 16 : -1).filter(i => i >= 0);
  console.log('row prefix hits at counters: ' + hits.slice(0, 12).join(','));
}
for (const want of LIVE) console.log('packed seen : ' + result.writer.packed.some(p => p.startsWith(want)));
// The row the writer produces for the captured chunk is known from a live
// before/after pair; matching it shows the fold and the merge are exact.
const livePacked = Buffer.from(LIVE[0], 'hex');
const liveRow = new Uint8Array(66);
foldBytesInto(C.wrCopy, livePacked, 0, livePacked, 0, liveRow, 0);
console.log('writer row  : ' + Buffer.from(liveRow.subarray(0, 16)).toString('hex'));
console.log('live row    : 00030602060607040203020606070504');

const story = containerFile('SARC');
const decoded = decode(story);
console.log('story bytes : ' + story.length);
console.log('story stream: ' + decoded.stream.length / 2 + ' bytes');
console.log('story head  : ' + decoded.stream.slice(0, 192));
const digits = s => [...s].map(c => (c.charCodeAt(0) - 48).toString(16).padStart(2, '0')).join('');
for (const anchor of ['19958', '2726']) {
  console.log('anchor ' + anchor + ' in stream: ' + decoded.stream.includes(digits(anchor)));
}

// Where, if anywhere, do the live packed arrays occur in the input? This
// separates a wrong fold from a wrong input pointer: the writer sees one
// packed array per sixteen byte chunk of the data part.
if (process.env.PROBE) {
  const full = fs.readFileSync(path.join(OTHER_ROOT, 'SARC0015~f3ad35e1a05a7da0/v15/0'));
  const liveInput = Buffer.from('8DB515DD073727523A619104D3330A00', 'hex');
  const livePacked = LIVE[0];
  const probePacked = Buffer.from(unpackChunk(liveInput, 16)).toString('hex');
  console.log('live input : ' + liveInput.toString('hex'));
  console.log('live packed: ' + livePacked);
  console.log('replay     : ' + probePacked);
  console.log('byte match : ' + [...livePacked].filter((c, i) => c === probePacked[i]).length + '/66');
  const wrRow = new Uint8Array(66);
  foldBytesInto(C.wrCopy, Buffer.from(livePacked, 'hex'), 0, Buffer.from(livePacked, 'hex'), 0, wrRow, 0);
  console.log('writer row : ' + Buffer.from(wrRow.subarray(0, 16)).toString('hex'));
  console.log('live after : 00030602060607040203020606070504');
  const prev = full.subarray(295536, 295552);
  const prevPacked = Buffer.from(unpackChunk(prev, 16)).toString('hex');
  const prevRow = new Uint8Array(66);
  foldBytesInto(C.wrCopy, Buffer.from(prevPacked, 'hex'), 0, Buffer.from(prevPacked, 'hex'), 0, prevRow, 0);
  console.log('prev packed: ' + prevPacked.slice(0, 64));
  console.log('prev row   : ' + Buffer.from(prevRow.subarray(0, 16)).toString('hex'));
  console.log('live before: 05040006010404030706050304040205');
  const wantRow = '05040006010404030706050304040205';
  const rowHits = [];
  const tmpRow = new Uint8Array(66);
  for (let at = 0; at + 16 <= full.length; at += 16) {
    const p = unpackChunk(full.subarray(at, at + 16), 16);
    foldBytesInto(C.wrCopy, p, 0, p, 0, tmpRow, 0);
    if (Buffer.from(tmpRow.subarray(0, 16)).toString('hex') === wantRow) rowHits.push(at);
  }
  console.log('row hits at file offsets: ' + rowHits.join(','));
  const allHits = [];
  function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === '0' || e.name === '1') {
        const file = fs.readFileSync(p);
        for (let at = 0; at + 16 <= file.length; at += 16) {
          const pp = unpackChunk(file.subarray(at, at + 16), 16);
          foldBytesInto(C.wrCopy, pp, 0, pp, 0, tmpRow, 0);
          if (Buffer.from(tmpRow.subarray(0, 16)).toString('hex') === wantRow) allHits.push(p + '@' + at);
        }
      }
    }
  }
  walk(path.dirname(path.dirname(OTHER_ROOT)));
  console.log('row hits across save files: ' + allHits.join(','));
  // Fit the remaining choices of the unpacker against this one known pair:
  // row order, lane constants, lane order at the combine and byte order.
  function variant(bytes, o) {
    const first = new Uint8Array(96);
    const second = new Uint8Array(96);
    const highAt = o.highAt === undefined ? 0x300 : o.highAt;
    for (let i = 0; i < 16; i++) {
      const b = bytes[o.reverse ? 15 - i : i];
      const at = 6 * i;
      for (let k = 0; k < 3; k++) {
        const a = TAB[(o.swapRows ? highAt : 0) + 3 * b + k];
        const c = TAB[(o.swapRows ? 0 : highAt) + 3 * b + k];
        const lo = o.swapSplit ? a >> 3 : a & 7;
        const hi = o.swapSplit ? a & 7 : a >> 3;
        const lo2 = o.swapSplit ? c >> 3 : c & 7;
        const hi2 = o.swapSplit ? c & 7 : c >> 3;
        first[at + 2 * k] = lo;
        first[at + 2 * k + 1] = hi;
        second[at + 2 * k] = lo2;
        second[at + 2 * k + 1] = hi2;
      }
    }
    let a = foldLane(first, o.swapConstants ? C.otherFirst : C.laneFirst,
      o.swapConstants ? C.otherStep : C.laneStep, o.swapConstants ? C.otherGather : C.laneGather);
    let b = foldLane(second, o.swapConstants ? C.laneFirst : C.otherFirst,
      o.swapConstants ? C.laneStep : C.otherStep, o.swapConstants ? C.laneGather : C.otherGather);
    if (o.swapCombine) { const t = a; a = b; b = t; }
    return Buffer.from(packWords(C.pack, foldBytes(C.combine, a, 0, b, 0), 0)).toString('hex');
  }
  const scores = [];
  for (const reverse of [true, false]) for (const swapRows of [false, true])
    for (const swapConstants of [false, true]) for (const swapCombine of [false, true])
      for (const swapSplit of [false, true]) for (const highAt of [0x100, 0x200, 0x300, 0x400]) {
        const o = { reverse, swapRows, swapConstants, swapCombine, swapSplit, highAt };
        const packed = variant(liveInput, o);
        let n = 0;
        while (n < 132 && packed[n] === livePacked[n]) n++;
        scores.push({ o, n, head: packed.slice(0, 32) });
      }
  scores.sort((x, y) => y.n - x.n);
  for (const s of scores.slice(0, 4)) console.log('variant ' + JSON.stringify(s.o) + ' -> ' + s.n + '/132 ' + s.head);
  for (const at of [295600, 295616]) {
    const chunk = full.subarray(at, at + 16);
    const packed = Buffer.from(unpackChunk(chunk, 16)).toString('hex');
    console.log('probe at ' + at + ': input ' + Buffer.from(chunk).toString('hex'));
    console.log('probe at ' + at + ': packed ' + packed.slice(0, 64));
    console.log('probe at ' + at + ': want   ' + LIVE[0]);
  }
  for (const want of LIVE) {
    let best = 0;
    let at = -1;
    for (let i = 0; i + 16 <= settings.length; i++) {
      const packed = Buffer.from(unpackChunk(settings.subarray(i, i + 16), 16)).toString('hex');
      let n = 0;
      while (n < want.length && packed[n] === want[n]) n++;
      if (n > best) { best = n; at = i; }
      if (n === want.length) break;
    }
    console.log('probe live packed: ' + want.slice(0, 16) + ' -> ' + best + '/' + want.length + ' at ' + at);
  }
}
}

export { decode, unpackChunk, foldBytes, foldBytesInto, foldTail, foldTailInto, packWords, makeWriter, decodeNibbles };
