import fs from 'node:fs';
import path from 'node:path';
const base = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001';
const needles = new Map();
for (const n of [19958, 2726]) {
  const u16 = Buffer.alloc(2); u16.writeUInt16LE(n);
  const u32 = Buffer.alloc(4); u32.writeUInt32LE(n);
  const f32 = Buffer.alloc(4); f32.writeFloatLE(n);
  needles.set(n + ' u16', u16);
  needles.set(n + ' u32', u32);
  needles.set(n + ' f32', f32);
  needles.set(n + ' text', Buffer.from(String(n)));
}
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name === '0' || e.name === '1') {
      const b = fs.readFileSync(p);
      for (const [label, needle] of needles) {
        const at = b.indexOf(needle);
        if (at >= 0) console.log(label, 'at', at, p);
      }
    }
  }
}
walk(base);
