// SPDX-License-Identifier: Apache-2.0
// End to end check of the editor in a real browser.
//
//   node tools/browser-check.mjs
//
// The script starts a local HTTP server that serves a *copy* of the save
// folder, launches Edge in headless mode, opens index.html over file://,
// installs a storage adapter that talks to that server and then drives the
// real user interface: pick the folder, load the settings container, change a
// value and apply it.
//
// The original save is never touched.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeSyntheticJsav } from '../tests/synthetic-jsav.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const webapp = path.resolve(here, '..');
// The console writes the slot directory with a leading dash and bumps the
// version folder on every save, so neither part is hard coded. A slot is the
// directory that holds the story containers.
const SAVE_PARENT = process.env.GTA_SAVE_ROOT ||
  'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001';

function findSlot(parent) {
  if (!fs.existsSync(parent)) return parent;
  const names = fs.readdirSync(parent).filter(name => {
    const full = path.join(parent, name);
    return fs.statSync(full).isDirectory()
      && fs.readdirSync(full).some(entry => entry.startsWith('SARC'));
  });
  names.sort();
  return names.length ? path.join(parent, names[0]) : parent;
}

const SAVE_ROOT = findSlot(SAVE_PARENT);

// Newest version folder of a container, the one the game just wrote.
function latest(container) {
  const dir = path.join(SAVE_ROOT, container);
  if (!fs.existsSync(dir)) return 'v0';
  const versions = fs.readdirSync(dir)
    .map(name => /^v(\d+)$/.exec(name))
    .filter(Boolean)
    .map(match => Number(match[1]));
  versions.sort((a, b) => b - a);
  return versions.length ? 'v' + versions[0] : 'v0';
}

const SETTINGS = 'SettingsProfileSettings~0b4e25fca06268d0';
const EDGE = process.env.EDGE_PATH ||
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 8731;
const DEBUG_PORT = 9333;

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok, detail });
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail ? '  — ' + detail : ''));
}

// ------------------------------------------------------------- save copy

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gta-save-'));
function copyTree(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name);
    const target = path.join(to, entry.name);
    if (entry.isDirectory()) copyTree(source, target);
    else fs.copyFileSync(source, target);
  }
}
copyTree(SAVE_ROOT, work);
console.log('save copy: ' + work);

// ---------------------------------------------------------- http server

// A minimal stored ZIP writer so the harness can hand the page a decoded
// archive without depending on the app being loaded first.
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildSyntheticArchive() {
  const entries = [
    ['xbox-backup.json', Buffer.from('{"schema":"saveglass.raw-backup.v2"}')],
    ['SARC0015/Save Game Data', Buffer.from(makeSyntheticJsav())],
    ['SARC0015/Save Game Header', Buffer.from('header')]
  ].map(([name, data]) => ({ name: Buffer.from(name, 'utf8'), data, crc: crc32(data) }));
  const local = entries.reduce((total, item) => total + 30 + item.name.length + item.data.length, 0);
  const central = entries.reduce((total, item) => total + 46 + item.name.length, 0);
  const out = Buffer.alloc(local + central + 22);
  let at = 0;
  for (const item of entries) {
    item.offset = at;
    out.writeUInt32LE(0x04034b50, at);
    out.writeUInt16LE(20, at + 4);
    out.writeUInt32LE(item.crc, at + 14);
    out.writeUInt32LE(item.data.length, at + 18);
    out.writeUInt32LE(item.data.length, at + 22);
    out.writeUInt16LE(item.name.length, at + 26);
    item.name.copy(out, at + 30);
    at += 30 + item.name.length;
    item.data.copy(out, at);
    at += item.data.length;
  }
  const centralStart = at;
  for (const item of entries) {
    out.writeUInt32LE(0x02014b50, at);
    out.writeUInt16LE(20, at + 4);
    out.writeUInt16LE(20, at + 6);
    out.writeUInt32LE(item.crc, at + 16);
    out.writeUInt32LE(item.data.length, at + 20);
    out.writeUInt32LE(item.data.length, at + 24);
    out.writeUInt16LE(item.name.length, at + 28);
    out.writeUInt32LE(item.offset, at + 42);
    item.name.copy(out, at + 46);
    at += 46 + item.name.length;
  }
  out.writeUInt32LE(0x06054b50, at);
  out.writeUInt16LE(entries.length, at + 8);
  out.writeUInt16LE(entries.length, at + 10);
  out.writeUInt32LE(at - centralStart, at + 12);
  out.writeUInt32LE(centralStart, at + 16);
  return out;
}

const server = http.createServer((request, response) => {
  // The page under test runs from file://, which has an opaque origin, so the
  // harness server has to allow cross origin requests.
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', '*');
  if (request.method === 'OPTIONS') {
    response.writeHead(204).end();
    return;
  }
  const relative = decodeURIComponent(request.url.split('?')[0]).replace(/^\/+/, '');
  const root = path.resolve(work);
  const target = path.resolve(root, relative);
  if (target !== root && !target.startsWith(root + path.sep)) {
    response.writeHead(403).end();
    return;
  }
  if (request.method === 'PUT') {
    const chunks = [];
    request.on('data', chunk => chunks.push(chunk));
    request.on('end', () => {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.concat(chunks));
      response.writeHead(200).end();
    });
    return;
  }
  if (request.method === 'DELETE') {
    fs.rmSync(target, { force: true });
    response.writeHead(200).end();
    return;
  }
  if (relative === 'decoded.zip') {
    response.writeHead(200, { 'content-type': 'application/zip' });
    response.end(buildSyntheticArchive());
    return;
  }
  fs.stat(target, (error, stats) => {
    if (!error && stats.isDirectory()) {
      const entries = fs.readdirSync(target, { withFileTypes: true }).map(entry => ({
        name: entry.name,
        directory: entry.isDirectory(),
        size: entry.isFile() ? fs.statSync(path.join(target, entry.name)).size : 0
      }));
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(entries));
      return;
    }
    fs.readFile(target, (readError, data) => {
      if (readError) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(data);
    });
  });
});
await new Promise(resolve => server.listen(PORT, '127.0.0.1', resolve));

// ------------------------------------------------------------- edge / cdp

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gta-edge-'));
const edge = spawn(EDGE, [
  '--headless=new',
  '--remote-debugging-port=' + DEBUG_PORT,
  '--user-data-dir=' + profile,
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-gpu',
  '--allow-file-access-from-files',
  'about:blank'
], { stdio: 'ignore' });

async function cdpTarget() {
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const response = await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/list');
      const targets = await response.json();
      const page = targets.find(target => target.type === 'page');
      if (page) return page;
    } catch { /* not up yet */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('Edge did not expose a debugging target.');
}

const target = await cdpTarget();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener('open', resolve, { once: true });
  socket.addEventListener('error', reject, { once: true });
});

let nextId = 1;
const pending = new Map();
const consoleMessages = [];
const exceptions = [];

socket.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    const { resolve, reject } = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) reject(new Error(message.error.message));
    else resolve(message.result);
    return;
  }
  if (message.method === 'Runtime.consoleAPICalled') {
    consoleMessages.push({
      type: message.params.type,
      text: message.params.args.map(arg => arg.value ?? arg.description ?? arg.type).join(' ')
    });
  }
  if (message.method === 'Runtime.exceptionThrown') {
    exceptions.push(message.params.exceptionDetails.exception?.description ||
      message.params.exceptionDetails.text);
  }
});

function send(method, params) {
  const id = nextId++;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
  }
  return result.result.value;
}

await send('Runtime.enable');
await send('Page.enable');

const url = 'file:///' + path.join(webapp, 'index.html').replace(/\\/g, '/');
console.log('opening ' + url);
await send('Page.navigate', { url });
await new Promise(resolve => setTimeout(resolve, 1500));

// --------------------------------------------------------------- the drive

check('the page loads without a script error', exceptions.length === 0, exceptions.join(' | '));

const title = await evaluate('document.title');
check('the page has a title', typeof title === 'string' && title.length > 0, title);

const hasApi = await evaluate('typeof window.GTA === "object" && typeof window.GTA.storage === "object"');
check('the editor API is exposed', hasApi === true);

const corePresent = await evaluate(
  '["bytes","cipher","joaat","jsonSource","asav","xboxContainer","settings","profile","storySlot","saveTree","fieldNames","storage"].every(k => window.GTA[k])'
);
check('every core module loaded', corePresent === true);

// Install an adapter that reads and writes the copy through the local server.
await evaluate(`(async () => {
  const base = 'http://127.0.0.1:${PORT}/';
  const toBytes = buffer => new Uint8Array(buffer);
  window.GTA.storage.use({
    mode: 'fsa',
    writable: true,
    label: 'Local folder',
    async list() {
      const out = { directories: [], files: [] };
      async function walk(prefix) {
        const listing = await (await fetch(base + prefix)).json();
        for (const entry of listing) {
          const path = prefix ? prefix + '/' + entry.name : entry.name;
          if (entry.directory) { out.directories.push(path); await walk(path); }
          else out.files.push({ path, name: entry.name, size: entry.size });
        }
      }
      await walk('');
      return out;
    },
    async readFile(path) { return toBytes(await (await fetch(base + path)).arrayBuffer()); },
    async writeFile(path, bytes) {
      await fetch(base + path, { method: 'PUT', body: bytes });
    },
    async ensureDir() {},
    async removeFile(path) { await fetch(base + path, { method: 'DELETE' }); },
    async describe() { return { name: 'copy', kind: 'directory' }; }
  });
  return true;
})()`);

const listed = await evaluate('(async () => { const l = await window.GTA.storage.list(); return l.files.length; })()');
check('the adapter lists the copied save files', listed === 9, listed + ' files');

// Drive the interface exactly like a player would.
await evaluate('document.getElementById("btn-reload").click()');
await new Promise(resolve => setTimeout(resolve, 800));

const treeNodes = await evaluate('document.querySelectorAll("#tree .tree-node").length');
check('the container tree is populated', treeNodes === 3, treeNodes + ' containers');

// Pick the settings container, the same way a player would.
const picked = await evaluate(`(async () => {
  const titles = Array.from(document.querySelectorAll('#tree .tree-title'));
  const target = titles.find(node => node.textContent.includes('SettingsProfileSettings'));
  if (!target) return false;
  target.click();
  await new Promise(resolve => setTimeout(resolve, 600));
  return true;
})()`);
check('the settings container can be opened', picked === true);

const groupTitles = await evaluate(
  'Array.from(document.querySelectorAll(".group-title span:first-child")).map(n => n.textContent).join(" | ")'
);
check('the settings groups are labelled', /audio/.test(groupTitles) && /camera/.test(groupTitles), groupTitles.slice(0, 120));

const rowCount = await evaluate('document.querySelectorAll(".row").length');
check('the field table has rows', rowCount > 150, rowCount + ' rows');

const labelledRows = await evaluate(
  'Array.from(document.querySelectorAll(".row .chip")).length'
);
check('fields carry name labels', labelledRows > 20, labelledRows + ' labelled');

// Change a value through the table and apply it.
const edited = await evaluate(`(() => {
  const rows = Array.from(document.querySelectorAll('.row'));
  const row = rows.find(r => r.textContent.includes('sfxLevel'));
  if (!row) return { ok: false, reason: 'row not found' };
  const input = row.querySelector('input.value.number');
  if (!input) return { ok: false, reason: 'input not found' };
  const before = input.value;
  input.value = '4';
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, before };
})()`);
check('a settings value can be edited in the table', edited.ok === true, JSON.stringify(edited));

const pendingChanges = await evaluate('document.querySelectorAll(".change").length');
check('the change is listed as pending', pendingChanges === 1, pendingChanges + ' changes');

await evaluate('document.getElementById("btn-apply").click()');
await new Promise(resolve => setTimeout(resolve, 1500));

const written = await evaluate(`(async () => {
  const bytes = await window.GTA.storage.readFile(${JSON.stringify(SETTINGS)} + '/' + ${JSON.stringify(latest(SETTINGS))} + '/0');
  const text = new TextDecoder().decode(bytes.subarray(0x170));
  const parsed = JSON.parse(text);
  return { value: parsed['$0x8c1c3948']['$0xb80c6ae8']['$0xee190b4e'], length: text.length };
})()`);
check('the edited value reached the file', written.value === 4, JSON.stringify(written));

const SETTINGS_VERSION = latest(SETTINGS);
const onDisk = fs.readFileSync(path.join(work, SETTINGS, SETTINGS_VERSION, '0'));
const original = fs.readFileSync(path.join(SAVE_ROOT, SETTINGS, SETTINGS_VERSION, '0'));
check('the edited block keeps its byte length', onDisk.length === original.length, onDisk.length + ' vs ' + original.length);

const headerIntact = onDisk.subarray(0, 0x170).equals(original.subarray(0, 0x170));
check('the ASAV header is untouched', headerIntact);

const backupExists = fs.existsSync(path.join(work, 'gta-backups'));
check('a backup was written', backupExists);

// The game checks the header block against the data block, so the editor has
// to rebuild it. Verify the pair on disk with the same function the game uses.
const headerOnDisk = fs.readFileSync(path.join(work, SETTINGS, SETTINGS_VERSION, '1'));
const headerOriginal = fs.readFileSync(path.join(SAVE_ROOT, SETTINGS, SETTINGS_VERSION, '1'));
check('the header block keeps its length', headerOnDisk.length === headerOriginal.length);
const signatureResult = await evaluate(`(() => {
  const header = new Uint8Array(${JSON.stringify(Array.from(headerOnDisk))});
  const data = new Uint8Array(${JSON.stringify(Array.from(onDisk))});
  const result = GTA.signature.verify(header, data);
  return { ok: result.ok, dataOk: result.dataOk, headerOk: result.headerOk };
})()`);
check('the rebuilt save signature verifies', signatureResult.ok === true, JSON.stringify(signatureResult));
check('the header block was actually rewritten', !headerOnDisk.equals(headerOriginal));

const originalUntouched = fs.readFileSync(path.join(SAVE_ROOT, SETTINGS, SETTINGS_VERSION, '0')).equals(original);
check('the original save is untouched', originalUntouched);

// The story slot holds a packed body rather than plain text, but the panel shows
// it as an ordinary table of addressed values.
await evaluate(`(async () => {
  const tree = document.querySelectorAll('#tree .tree-title');
  for (const node of tree) if (node.textContent.includes('SARC0015')) { node.click(); break; }
  return true;
})()`);
await new Promise(resolve => setTimeout(resolve, 800));
const storyText = await evaluate('document.getElementById("content").textContent');
check('the story panel lists addressed values',
  /Story values/.test(storyText) && /\$0x00000000/.test(storyText));
check('the story panel counts its values',
  /shows them as [\d,]+ rows/.test(storyText) && /Values/.test(storyText));

// Paging walks the body, so a later page has to start where the first one ended.
const storyPaging = await evaluate(`(() => {
  const next = Array.from(document.querySelectorAll('.toolbar button'))
    .find(button => button.textContent === 'Next');
  if (!next) return { ok: false, reason: 'Next not found' };
  next.click();
  const first = document.querySelector('.row .row-label strong').textContent;
  document.querySelector('.toolbar button').click();
  const back = document.querySelector('.row .row-label strong').textContent;
  return { ok: first.includes('$0x00000018') && back.includes('$0x00000000'), first, back };
})()`);
check('story paging moves through the body', storyPaging.ok === true, JSON.stringify(storyPaging));

// Finding a value by number has to narrow the list down.
const storyFilter = await evaluate(`(() => {
  const input = document.querySelector('.toolbar input.search[type="search"]');
  if (!input) return { ok: false, reason: 'search box not found' };
  input.value = '7';
  input.dispatchEvent(new Event('input', { bubbles: true }));
  const hits = document.getElementById('content').textContent;
  const cleared = document.querySelector('.toolbar input.search[type="search"]');
  cleared.value = '';
  cleared.dispatchEvent(new Event('input', { bubbles: true }));
  return { ok: /matches/.test(hits) };
})()`);
check('story values can be found by number', storyFilter.ok === true, JSON.stringify(storyFilter));

// Edit one value and apply it: the body has to keep its byte length and the save
// signature has to be rebuilt. The target is another number the body already
// carries in the same read, which the packed byte can reproduce exactly.
const storyEdit = await evaluate(`(() => {
  const labelled = label => Array.from(document.querySelectorAll('.row'))
    .find(row => row.querySelector('.row-label strong').textContent.trim() === label);
  const row = labelled('$0x00000001');
  if (!row) return { ok: false, reason: 'row not found' };
  const input = row.querySelector('.row-value input.value.number');
  if (!input) return { ok: false, reason: 'value input not found' };
  const before = Number(input.value);
  // Reads 3, 4 and 5 share the byte shape of this read, so one of their numbers
  // fits it exactly.
  const after = ['$0x00000003', '$0x00000004', '$0x00000005']
    .map(label => labelled(label))
    .map(other => Number(other.querySelector('.row-value input.value.number').value))
    .find(candidate => candidate !== before);
  if (!Number.isFinite(after)) return { ok: false, reason: 'no spare number to set' };
  input.value = String(after);
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true, before, after };
})()`);
check('a story value can be edited in decimal', storyEdit.ok === true, JSON.stringify(storyEdit));

const storyPending = await evaluate('document.querySelectorAll(".change").length');
check('the story change is listed as pending', storyPending === 1, storyPending + ' changes');

await evaluate('document.getElementById("btn-apply").click()');
await new Promise(resolve => setTimeout(resolve, 1500));

const STORY = 'SARC0015~f3ad35e1a05a7da0';
const STORY_VERSION = latest(STORY);
// The payload length the container expects, read straight from the header of
// the untouched copy: the body starts after the larger of the two offsets and
// runs to the end of the block, which leaves 16 bytes of nonce in between.
const storySource = fs.readFileSync(path.join(SAVE_ROOT, STORY, STORY_VERSION, '0'));
const storyOffset = Math.max(
  storySource[16] | (storySource[17] << 8),
  storySource[20] | (storySource[21] << 8)
);
const STORY_LENGTH = storySource.length - storyOffset;

const storyWritten = await evaluate(`(async () => {
  const path = ${JSON.stringify(STORY)} + '/' + ${JSON.stringify(STORY_VERSION)} + '/';
  const data = await window.GTA.storage.readFile(path + '0');
  const headerBytes = await window.GTA.storage.readFile(path + '1');
  const header = window.GTA.asav.parseAsav(data);
  const rows = window.GTA.storySlot.values(header.payload, { limit: 4 });
  const signed = window.GTA.signature.verify(headerBytes, data);
  const edited = rows.find(row => row.index === 1);
  return { value1: edited.value, length: header.payload.length, ok: signed.ok };
})()`);
check('the edited value survives the write', storyWritten.value1 === storyEdit.after,
  JSON.stringify(storyWritten));
check('the story body keeps its byte length', storyWritten.length === STORY_LENGTH,
  storyWritten.length + ' vs ' + STORY_LENGTH);
check('the rebuilt story signature verifies', storyWritten.ok === true, JSON.stringify(storyWritten));

// ------------------------------------------------- decoded save workspace

// Build a synthetic decoded archive and hand it to the file input.
const decoded = await evaluate(`(async () => {
  const response = await fetch('http://127.0.0.1:${PORT}/decoded.zip');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const file = new File([bytes], 'decoded.zip', { type: 'application/zip' });
  const transfer = new DataTransfer();
  transfer.items.add(file);
  const input = document.getElementById('decoded-input');
  input.files = transfer.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 900));
  return {
    content: document.getElementById('content').textContent,
    notice: document.getElementById('notice').textContent,
    status: document.getElementById('status').textContent
  };
})()`);
check('a decoded archive can be opened', /Decoded story save/i.test(decoded.content),
  'notice: ' + decoded.notice + ' | status: ' + decoded.status);

const decodedRows = await evaluate('document.querySelectorAll(".row").length');
check('the decoded story save lists its fields', decodedRows >= 2, decodedRows + ' rows');

const decodedEdit = await evaluate(`(() => {
  const rows = Array.from(document.querySelectorAll('.row'));
  const row = rows.find(r => r.textContent.includes('Health'));
  if (!row) return { ok: false };
  const input = row.querySelector('input.value.number');
  input.value = '200';
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return { ok: true };
})()`);
check('a gameplay value can be edited', decodedEdit.ok === true);

const pendingStory = await evaluate('document.querySelectorAll(".change").length');
check('the story change is listed as pending', pendingStory === 1, pendingStory + ' changes');

const errors = consoleMessages.filter(message => message.type === 'error');
check('no console errors were logged', errors.length === 0, errors.map(e => e.text).join(' | '));

// ------------------------------------------------------------------ done

socket.close();
edge.kill();
await new Promise(resolve => setTimeout(resolve, 700));
server.close();
fs.rmSync(work, { recursive: true, force: true });
try {
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
} catch {
  // Edge may still hold a handle on its profile directory. It lives in the
  // system temp folder and is not part of the project.
}

const failed = results.filter(result => !result.ok);
console.log('\n' + (results.length - failed.length) + ' passed, ' + failed.length + ' failed');
process.exit(failed.length ? 1 : 0);
