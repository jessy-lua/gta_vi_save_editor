// Build the hash-name dictionary (src/data/hash-names.json) from every
// source the reference projects ship:
//   - gta6-hash-database TSVs (save tables, game data, radio)
//   - save-garage's Python engine tables (0x…: 'Name' dict literals — save
//     keys, sections, item names, stats, game labels, text labels, …)
//
// Sources are ranked: curated save tables and the save-garage engine win
// over the general game data. The committed JSON is the app's complete
// offline dictionary — every hash any reference tool can resolve, ours
// resolves too.

import fs from 'node:fs';
import path from 'node:path';

const DB = 'references/gta6-hash-database/data';
const SG = 'references/save-garage/engine';
const OUT = path.resolve('src/data/hash-names.json');
// Hashes observed in real saves (keys, index identities and ID-like values)
// — see work/scan-save-hashes.mjs. Community bulk entries are kept only when
// they hit this set, so the shipped dictionary carries exactly what saves
// use, not the 1.4M-entry archive-path brute force.
const OBSERVED = fs.existsSync('tools/observed-hashes.json')
  ? new Set(JSON.parse(fs.readFileSync('tools/observed-hashes.json', 'utf8')))
  : null;

const CONFIDENCE_RANK = { confirmed: 3, likely: 2, possible: 1, speculative: 0 };

const entries = new Map(); // hash -> { name, rank, source }

// joaat for the self-verification pass (exact-case and lowercase variants).
function joaat(text) {
  let h = 0;
  for (let i = 0; i < text.length; i++) {
    h = (h + text.charCodeAt(i)) >>> 0;
    h = (h + (h << 10)) >>> 0;
    h = (h ^ (h >>> 6)) >>> 0;
  }
  h = (h + (h << 3)) >>> 0;
  h = (h ^ (h >>> 11)) >>> 0;
  return (h + (h << 15)) >>> 0;
}

function offer(hash, name, rank, source) {
  hash = hash.toLowerCase();
  if (!/^[0-9a-f]{8}$/.test(hash)) return;
  name = String(name).trim();
  if (!name || name.length > 120) return;
  // Independence check: a name that recomputes to its own hash is a proven
  // field name (always top rank). Anything else is a curated display label
  // from the reference app (hash of an internal key) and never outranks a
  // proven name.
  const value = Number(BigInt('0x' + hash));
  const proven = joaat(name) === value || joaat(name.toLowerCase()) === value;
  rank = proven ? 3 : Math.min(rank, 2);
  const existing = entries.get(hash);
  if (!existing || rank > existing.rank) {
    entries.set(hash, { name, rank, source });
  }
}

// ---- gta6-hash-database TSVs --------------------------------------------
const TSV_SETS = [
  { dir: path.join(DB, 'save'), files: fs.existsSync(path.join(DB, 'save')) ? fs.readdirSync(path.join(DB, 'save')).filter(f => f.endsWith('.tsv')) : [], rank: CONFIDENCE_RANK },
  { dir: path.join(DB, 'game'), files: ['game_data.tsv'], rank: { default: 2 } },
  { dir: path.join(DB, 'radio'), files: fs.existsSync(path.join(DB, 'radio')) ? fs.readdirSync(path.join(DB, 'radio')).filter(f => f.endsWith('.tsv')) : [], rank: { default: 2 } }
];

for (const set of TSV_SETS) {
  for (const file of set.files) {
    const full = path.join(set.dir, file);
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
      const confidence = confCol >= 0 ? cols[confCol]?.trim() : null;
      const rank = confidence ? (set.rank[confidence] ?? 0) : (set.rank.default ?? 2);
      offer(cols[hashCol], cols[nameCol], rank, file.replace('.tsv', ''));
    }
  }
}

// ---- save-garage Python engine tables ------------------------------------
// Dict literals of the shape 0x…: 'Name' (or "Name"), including multi-entry
// lines. Only curated tables — these files state confirmed/likely names.
if (fs.existsSync(SG)) {
  const hexName = /0x([0-9a-fA-F]{8})\s*:\s*['"]([^'"]+)['"]/g;
  const nameHex = /['"]([^'"]{1,80})['"]\s*:\s*0x([0-9a-fA-F]{8})/g;
  for (const file of fs.readdirSync(SG).filter(f => f.endsWith('.py'))) {
    const text = fs.readFileSync(path.join(SG, file), 'utf8');
    let m;
    while ((m = hexName.exec(text))) offer(m[1], m[2], 3, 'savegarage:' + file);
    while ((m = nameHex.exec(text))) offer(m[2], m[1], 3, 'savegarage:' + file);
  }
}

// ---- save-garage runtime table -------------------------------------------
// tools/savegarage-runtime-names.json is dumped from the reference app's own
// Python engine (hashnames._table() plus module family constants) — see
// work/analyze-unknowns.mjs. Curated name rows (kind | label | name) rank as
// proven; bare family/constant notes rank as labels.
{
  const runtime = 'tools/savegarage-runtime-names.json';
  if (fs.existsSync(runtime)) {
    const dump = JSON.parse(fs.readFileSync(runtime, 'utf8'));
    let named = 0, hinted = 0;
    for (const [hash, note] of Object.entries(dump)) {
      // 'kind | label | name' (3 parts) is a proven name; 2 parts is a display
      // label; a module-constant note ('money.SEC_INV') is the reference
      // app's own family hint for the hash — an approximate name, kept (the
      // module path stays in the source field for the inspector).
      const parts = note.split(' | ');
      if (parts.length === 3) { offer(hash, parts[2], 3, 'savegarage:runtime'); named++; }
      else if (parts.length === 2) { offer(hash, parts[1], 2, 'savegarage:label'); hinted++; }
      else if (note.includes('.')) {
        const [mod, varName] = note.split('.');
        offer(hash, varName, 2, `savegarage:${mod} constant`);
        hinted++;
      } else hinted++;
    }
    console.log(`save-garage runtime table: ${named} named, ${hinted} label/family hints`);
  }
}

// ---- names combed out of save-garage's code -------------------------------
// work/analyze-unknowns.mjs matches unknown hashes against every string
// literal in the save-garage repo (the app builds many names at runtime).
{
  const harvested = 'tools/harvested-names.json';
  if (fs.existsSync(harvested)) {
    const dump = JSON.parse(fs.readFileSync(harvested, 'utf8'));
    let n = 0;
    for (const [hash, hit] of Object.entries(dump)) {
      offer(hash, hit.name, 2, 'savegarage:harvested');
      n++;
    }
    console.log(`harvested from save-garage code: ${n}`);
  }
  // BuckMe checking boxes documented in money.py's header (no constant forms).
  const boxes = {
    '26457c8e': 'checking money box 15000 (BuckMe)',
    '33894998': 'checking money box 85000 (BuckMe)',
    '00fc0216': 'checking money box (BuckMe)',
    'db44180c': 'checking money box (BuckMe)'
  };
  for (const [hash, name] of Object.entries(boxes)) offer(hash, name, 2, 'savegarage:docstring');
}

// ---- community bulk -------------------------------------------------------
// The 1.4M-entry brute-force tables (archive entry names, script internals)
// are streamed: only hashes observed in real saves are kept.
if (OBSERVED && fs.existsSync(path.join(DB, 'community'))) {
  let kept = 0;
  for (const file of fs.readdirSync(path.join(DB, 'community')).filter(f => f.endsWith('.tsv'))) {
    const lines = fs.readFileSync(path.join(DB, 'community', file), 'utf8').split(/\r?\n/);
    const header = lines[0].split('\t');
    const hashCol = header.indexOf('hash');
    const nameCol = header.indexOf('name');
    if (hashCol < 0 || nameCol < 0) continue;
    for (const line of lines.slice(1)) {
      if (!line) continue;
      const cols = line.split('\t');
      const hash = cols[hashCol]?.trim().toLowerCase();
      if (!OBSERVED.has(hash)) continue;
      offer(hash, cols[nameCol], 2, 'community:observed');
      kept++;
    }
  }
  console.log(`community: kept ${kept} entries observed in real saves`);
} else if (!OBSERVED) {
  console.log('community: skipped (no tools/observed-hashes.json — run work/scan-save-hashes.mjs)');
}

const out = {};
for (const [hash, { name, rank, source }] of [...entries].sort((a, b) => a[0].localeCompare(b[0]))) {
  out[hash] = [name, rank, source];
}
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out));
console.log(`wrote ${OUT}: ${Object.keys(out).length} names`);
