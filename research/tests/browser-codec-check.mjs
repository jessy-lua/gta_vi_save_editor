// Verifies the self-contained browser bundle decodes and re-signs a real slot.
import fs from 'node:fs';
import assert from 'node:assert/strict';
global.window = {};
await import('../js/core/storysave-browser.js');
const image = fs.readFileSync('D:/Games/game_scarlett/game_scarlett_master.exe');
const raw = fs.readFileSync('D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a/SARC0014~f3ad36e1a05a7f53/v18/0');
const codec = window.StorySave.createCodec(new Uint8Array(image));
const shown = window.StorySave.inspect(new Uint8Array(raw), codec);
assert.equal(shown.meta.slot, 'SARC0014');
assert.equal(shown.fields.cash.value, 11893);
const edited = window.StorySave.edit(new Uint8Array(raw), codec, { cash: 15000 });
assert.equal(edited.fields.cash.value, 15000);
assert.ok(edited.changes.length >= 1);
console.log('3 passed, 0 failed (browser bundle)');
