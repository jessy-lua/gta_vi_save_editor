// SPDX-License-Identifier: Apache-2.0
// Collects every hash→name pair from all save-related repositories, not just
// the hash database TSVs: save-garage Python tables, other TSVs and JSON keys.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'D:/bak/source/xbox/save-related';
const index = Object.create(null);
function add(hash, name) {
  const h = String(hash).toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(h)) return;
  const n = String(name).trim().split(/[\t,]/)[0];
  if (!n || n.length > 160) return;
  if (!index[h]) index[h] = n;
  else if (!index[h].split(',').includes(n)) index[h] += ',' + n;
}
function scan(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.name === '.git' || e.name === 'node_modules') continue;
    if (e.isDirectory()) { scan(p); continue; }
    if (e.name.endsWith('.tsv')) {
      for (const line of fs.readFileSync(p, 'utf8').split('\n').slice(1)) {
        const f = line.split('\t');
        if (f.length >= 2) add(f[0], f[1]);
      }
    } else if (e.name.endsWith('.py')) {
      const text = fs.readFileSync(p, 'utf8');
      const re = /(?:0x)?([0-9a-f]{8})\s*:\s*['"]([A-Za-z0-9_.$@#%&()+\-/\[\] ]+)['"]/gi;
      let m;
      while ((m = re.exec(text))) add(m[1], m[2]);
      const re2 = /['"]\$?0x([0-9a-f]{8})['"]\s*:\s*['"]([A-Za-z0-9_.$@#%&()+\-/\[\] ]+)['"]/gi;
      while ((m = re2.exec(text))) add(m[1], m[2]);
    }
  }
}
scan(ROOT);
const all = Object.entries(index);
fs.writeFileSync('data/hash-index.json', JSON.stringify(index));
const primary = Object.create(null);
for (const [h, names] of all) primary[h] = names.split(',')[0];
fs.writeFileSync('js/data/hash-names.js',
  '(function (GTA) {\n  "use strict";\n  GTA.hashNames = ' + JSON.stringify(primary) + ';\n})(window.GTA);\n');
console.log('collected', all.length, 'hashes; ScriptSaveBlock =', primary['24d043f2'],
  '; index bytes', fs.statSync('data/hash-index.json').size);
