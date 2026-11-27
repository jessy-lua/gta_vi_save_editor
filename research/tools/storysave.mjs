// SPDX-License-Identifier: Apache-2.0
// Node bridge to the integrated StorySave codec. Offline: reads the title image
// as data only and never executes it.
//
//   node tools/storysave.mjs inspect <file>
//   node tools/storysave.mjs edit <file> --set cash=123 --out file.viss
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const story = require('../vendor/storysave/lib/story.cjs');

const IMAGE = 'D:/Games/game_scarlett/game_scarlett_master.exe';
const DEFAULT = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0014~f3ad36e1a05a7f53/v18/0';

function args(argv) {
  const out = { cmd: argv[2] || 'inspect', input: argv[3] || DEFAULT, fields: {}, out: null };
  for (let i = 4; i < argv.length; i++) {
    if (argv[i] === '--set') {
      const [k, v] = argv[++i].split('=');
      out.fields[k] = Number(v);
    } else if (argv[i] === '--out') out.out = argv[++i];
  }
  return out;
}

function main() {
  const a = args(process.argv);
  const codec = story.codec(IMAGE);
  const raw = fs.readFileSync(a.input);
  const opened = story.openStory(raw, codec);
  console.log(JSON.stringify({ meta: opened.meta, fields: opened.mapping.fields, states: opened.mapping.states }, null, 2));
  if (a.cmd === 'edit') {
    const changes = Object.keys(a.fields).length
      ? story.rebuild(raw, codec, opened, { fields: a.fields })
      : { data: raw, changes: [] };
    console.error('changes:', JSON.stringify(changes.changes));
    if (a.out) {
      fs.writeFileSync(a.out, changes.data);
      const verify = story.openStory(fs.readFileSync(a.out), codec);
      console.error('verified cash:', verify.mapping.fields.cash?.value, 'stash:', verify.mapping.fields.stash?.value);
      console.error('wrote', a.out, fs.statSync(a.out).size, 'bytes');
    }
  }
}

try { main(); } catch (e) { console.error('FAIL:', e.message); process.exitCode = 1; }
