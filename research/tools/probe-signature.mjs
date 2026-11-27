// SPDX-License-Identifier: Apache-2.0
// Check the save signature of every container in the save folder.
//
//   node tools/probe-signature.mjs
//
// The game loads a save only when the "Save Game Header" block agrees with
// the "Save Game Data" block. This probe recomputes both hashes and prints
// whether the pair on disk still verifies. It never writes.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const webapp = path.resolve(here, '..');
const SAVE_ROOT = process.env.GTA_SAVE_ROOT ||
  'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a';

globalThis.window = globalThis;
for (const file of ['js/core/namespace.js', 'js/core/bytes.js', 'js/core/signature.js']) {
  vm.runInThisContext(fs.readFileSync(path.join(webapp, file), 'utf8'), { filename: file });
}
const GTA = globalThis.GTA;

function containers(root) {
  const out = [];
  for (const name of fs.readdirSync(root)) {
    const dir = path.join(root, name);
    if (!fs.statSync(dir).isDirectory()) continue;
    if (!/^(.+)~([0-9a-fA-F]{16})$/.test(name)) continue;
    for (const version of fs.readdirSync(dir).sort()) {
      const versionDir = path.join(dir, version);
      if (!fs.statSync(versionDir).isDirectory()) continue;
      const files = fs.readdirSync(versionDir);
      out.push({ name, version, dir: versionDir, files });
    }
  }
  return out;
}

if (!fs.existsSync(SAVE_ROOT)) {
  console.log('save folder not found: ' + SAVE_ROOT);
  process.exit(1);
}

let failures = 0;
for (const container of containers(SAVE_ROOT)) {
  const read = file => new Uint8Array(fs.readFileSync(path.join(container.dir, file)));
  const data = container.files.includes('0') ? read('0') : null;
  const header = container.files.includes('1') ? read('1') : null;
  const label = container.name + '/' + container.version;
  if (!data || !header || header.length !== GTA.signature.HEADER_SIZE) {
    console.log('  ?    ' + label + '  (no header block)');
    continue;
  }
  const result = GTA.signature.verify(header, data);
  const info = GTA.signature.describe(header);
  if (result.ok) {
    console.log('  ok   ' + label +
      '  data ' + data.length + ' bytes' +
      '  name "' + info.name + '"' +
      '  data hash 0x' + result.dataHash.toString(16) +
      '  header hash 0x' + result.headerHash.toString(16));
  } else {
    failures++;
    console.log('  BAD  ' + label +
      '  data hash stored 0x' + result.storedDataHash.toString(16) +
      ' computed 0x' + result.dataHash.toString(16) +
      '  header hash stored 0x' + result.storedHeaderHash.toString(16) +
      ' computed 0x' + result.headerHash.toString(16));
  }
}

console.log(failures ? '\n' + failures + ' container(s) do not verify' : '\nevery container verifies');
process.exit(failures ? 1 : 0);
