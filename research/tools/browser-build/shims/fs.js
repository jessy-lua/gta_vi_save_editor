// Minimal virtual file system: the browser provides the title image bytes.
const files = new Map();
function setFile(name, bytes) { files.set(String(name), Buffer.from(bytes)); }
let wasm = null;
function setWasm(base64) { wasm = Buffer.from(base64, 'base64'); }
function readFileSync(name) {
  if (/iced_x86_bg\.wasm$/i.test(String(name)) && wasm) return wasm;
  if (!files.has(String(name))) throw new Error('No virtual file: ' + name);
  return files.get(String(name));
}
function statSync(name) {
  if (!files.has(String(name))) throw new Error('No virtual file: ' + name);
  return { size: files.get(String(name)).length };
}
module.exports = { setFile, setWasm, readFileSync, statSync };
