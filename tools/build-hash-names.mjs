// Build the hash-name dictionary subset (src/data/hash-names.json) from the
// gta6-hash-database checkout. Only the save-relevant tables are included —
// the runtime lookup is a plain object map keyed by the lowercase hash hex.

import fs from 'node:fs';
import path from 'node:path';

const DB = process.argv[2] || 'references/gta6-hash-database/data/save';
const OUT = path.resolve('src/data/hash-names.json');

// Tables worth shipping for the editor's panels (the radio/traffic/game_data
// sets are far too large for a browser bundle and unused in the save UI).
const TABLES = [
  'json_keys.tsv',
  'items.tsv',
  'sections.tsv',
  'slots.tsv',
  'stat_bases.tsv',
  'stat_owners.tsv',
  'stat_qualifiers.tsv',
  'stat_screen_labels.tsv',
  'suffix_text_ids.tsv',
  'text_ids.tsv',
  'missions_and_tasks.tsv',
  'vehicle_compendium.tsv',
  'collectibles.tsv',
  'gang_operations.tsv',
  'robbery_locations.tsv'
];

const CONFIDENCE_RANK = { confirmed: 3, likely: 2, possible: 1, speculative: 0 };
const names = new Map();

for (const file of TABLES) {
  const full = path.join(DB, file);
  if (!fs.existsSync(full)) continue;
  const lines = fs.readFileSync(full, 'utf8').split(/\r?\n/);
  const header = lines[0].split('\t');
  const hashCol = header.indexOf('hash');
  const nameCol = header.indexOf('name');
  const confCol = header.indexOf('confidence');
  if (hashCol < 0 || nameCol < 0) continue;
  for (const line of lines.slice(1)) {
    if (!line) continue;
    const cols = line.split('\t');
    const hash = cols[hashCol]?.trim().toLowerCase();
    const name = cols[nameCol]?.trim();
    const confidence = confCol >= 0 ? cols[confCol]?.trim() : 'confirmed';
    if (!/^[0-9a-f]{8}$/.test(hash) || !name) continue;
    const rank = CONFIDENCE_RANK[confidence] ?? 0;
    const existing = names.get(hash);
    if (!existing || rank > existing.rank) {
      names.set(hash, { name, rank, source: file.replace('.tsv', '') });
    }
  }
}

const out = {};
for (const [hash, { name, rank, source }] of [...names].sort((a, b) => a[0].localeCompare(b[0]))) {
  out[hash] = [name, rank, source];
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`wrote ${OUT}: ${Object.keys(out).length} names from ${TABLES.length} tables`);
