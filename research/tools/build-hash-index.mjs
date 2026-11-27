// SPDX-License-Identifier: Apache-2.0
// Merges every TSV in the fetched GTA VI hash database into one lookup index,
// plus a small save-focused subset suitable for the browser UI.
import fs from 'node:fs';
import path from 'node:path';

const root = 'data/hash-database';
const index = Object.create(null);
const saveNames = Object.create(null);
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.tsv')) {
      const isSave = p.split(path.sep).includes('save');
      for (const line of fs.readFileSync(p, 'utf8').split('\n').slice(1)) {
        const f = line.split('\t');
        const h = (f[0] || '').toLowerCase();
        const name = (f[1] || '').split(',')[0];
        if (!/^[0-9a-f]{8}$/.test(h) || !name) continue;
        if (!index[h]) index[h] = name;
        else if (!index[h].split(',').includes(name)) index[h] += ',' + name;
        if (isSave && !saveNames[h]) saveNames[h] = name;
      }
    }
  }
}
walk(root);
fs.writeFileSync('data/hash-index.json', JSON.stringify(index));
fs.writeFileSync('js/data/hash-names.json', JSON.stringify(saveNames));
// The browser copy carries every known hash so settings fields resolve too.
const primary = Object.create(null);
for (const [h, names] of Object.entries(index)) primary[h] = names.split(',')[0];
fs.writeFileSync('js/data/hash-names.js',
  '(function (GTA) {\n  "use strict";\n  GTA.hashNames = ' + JSON.stringify(primary) + ';\n})(window.GTA);\n');
console.log('all hashes', Object.keys(index).length, 'index bytes', fs.statSync('data/hash-index.json').size,
  'save names', Object.keys(saveNames).length, 'browser bytes', fs.statSync('js/data/hash-names.json').size);
