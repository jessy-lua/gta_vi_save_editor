// Bundled entry for the browser build: everything needed to decode, edit and
// re-sign a raw story slot, with no server and no Node APIs at runtime.
const story = require('../../vendor/storysave/lib/story.cjs');
const fsShim = require('./shims/fs.js');
import wasmBase64 from '../../vendor/storysave/vendor/iced/iced_x86_bg.wasm';
fsShim.setWasm(wasmBase64);

function createCodec(imageBytes) {
  fsShim.setFile('image.bin', imageBytes);
  return story.codec('image.bin');
}
function inspect(bytes, codec) {
  const opened = story.openStory(Buffer.from(bytes), codec);
  return { meta: opened.meta, fields: opened.mapping.fields,
    bindings: opened.mapping.bindings, states: opened.mapping.states };
}
function edit(bytes, codec, fields) {
  const original = Buffer.from(bytes);
  const opened = story.openStory(original, codec);
  const result = story.rebuild(original, codec, opened, { fields: fields || {} });
  const after = story.openStory(result.data, codec);
  return { data: result.data, changes: result.changes, meta: after.meta,
    fields: after.mapping.fields, bindings: after.mapping.bindings };
}
window.StorySave = { createCodec, inspect, edit };
