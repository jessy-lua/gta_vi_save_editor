// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const run = args => JSON.parse(execFileSync(process.execPath,
  ['tools/storysave.mjs', ...args], { encoding: 'utf8' }));
const input = 'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0014~f3ad36e1a05a7f53/v18/0';
const out = path.join(os.tmpdir(), 'storysave-check-' + process.pid + '.viss');
try {
  const shown = run(['inspect', input]);
  assert.equal(shown.meta.slot, 'SARC0014');
  assert.equal(shown.fields.cash.value, 11893);
  assert.equal(shown.fields.stash.value, 7988);
  run(['edit', input, '--set', 'cash=15000', '--set', 'clockMinute=23', '--out', out]);
  const after = run(['inspect', out]);
  assert.equal(after.fields.cash.value, 15000);
  assert.equal(after.fields.clockMinute.value, 23);
  assert.ok(fs.statSync(out).size > 0);
  console.log('3 passed, 0 failed');
} finally {
  if (fs.existsSync(out)) fs.unlinkSync(out);
}
