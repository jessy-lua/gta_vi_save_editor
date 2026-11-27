// SPDX-License-Identifier: Apache-2.0
// Capture screenshots of the editor so the layout can be reviewed.
//
//   node tools/screenshot.mjs [outputDir]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const webapp = path.resolve(here, '..');
const outDir = process.argv[2] || path.join(webapp, 'docs');
const SAVE_ROOT = process.env.GTA_SAVE_ROOT ||
  'D:/Games/game_scarlett/_cache/7952987A/saves/0009000000000001/00000000-0000-0000-0000-00007952987a';
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PORT = 8732;
const DEBUG_PORT = 9334;

fs.mkdirSync(outDir, { recursive: true });

const server = http.createServer((request, response) => {
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET, PUT, DELETE, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', '*');
  if (request.method === 'OPTIONS') return response.writeHead(204).end();
  const relative = decodeURIComponent(request.url.split('?')[0]).replace(/^\/+/, '');
  const target = path.resolve(SAVE_ROOT, relative);
  if (!target.startsWith(path.resolve(SAVE_ROOT))) return response.writeHead(403).end();
  fs.stat(target, (error, stats) => {
    if (!error && stats.isDirectory()) {
      const entries = fs.readdirSync(target, { withFileTypes: true }).map(entry => ({
        name: entry.name,
        directory: entry.isDirectory(),
        size: entry.isFile() ? fs.statSync(path.join(target, entry.name)).size : 0
      }));
      response.writeHead(200, { 'content-type': 'application/json' });
      return response.end(JSON.stringify(entries));
    }
    fs.readFile(target, (readError, data) => {
      if (readError) return response.writeHead(404).end();
      response.writeHead(200, { 'content-type': 'application/octet-stream' });
      response.end(data);
    });
  });
});
await new Promise(resolve => server.listen(PORT, '127.0.0.1', resolve));

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'gta-shot-'));
const edge = spawn(EDGE, [
  '--headless=new', '--remote-debugging-port=' + DEBUG_PORT, '--user-data-dir=' + profile,
  '--no-first-run', '--disable-gpu', '--hide-scrollbars', '--window-size=1500,1000', 'about:blank'
], { stdio: 'ignore' });

async function target() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + DEBUG_PORT + '/json/list')).json();
      const page = list.find(item => item.type === 'page');
      if (page) return page;
    } catch { /* not ready */ }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error('no target');
}

const page = await target();
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }));
let nextId = 1;
const pending = new Map();
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (message.id && pending.has(message.id)) {
    pending.get(message.id).resolve(message.result);
    pending.delete(message.id);
  }
});
const send = (method, params) => {
  const id = nextId++;
  socket.send(JSON.stringify({ id, method, params }));
  return new Promise(resolve => pending.set(id, { resolve }));
};
const evaluate = expression => send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });

await send('Runtime.enable');
await send('Page.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1000, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: 'file:///' + path.join(webapp, 'index.html').replace(/\\/g, '/') });
await new Promise(resolve => setTimeout(resolve, 1500));

await evaluate(`(async () => {
  const base = 'http://127.0.0.1:${PORT}/';
  window.GTA.storage.use({
    mode: 'fsa', writable: true, label: 'Local folder',
    async list() {
      const out = { directories: [], files: [] };
      async function walk(prefix) {
        const listing = await (await fetch(base + prefix)).json();
        for (const entry of listing) {
          const p = prefix ? prefix + '/' + entry.name : entry.name;
          if (entry.directory) { out.directories.push(p); await walk(p); }
          else out.files.push({ path: p, name: entry.name, size: entry.size });
        }
      }
      await walk(''); return out;
    },
    async readFile(path) { return new Uint8Array(await (await fetch(base + path)).arrayBuffer()); },
    async writeFile() {}, async ensureDir() {}, async removeFile() {},
    async describe() { return { name: 'save', kind: 'directory' }; }
  });
  document.getElementById('btn-reload').click();
  await new Promise(r => setTimeout(r, 900));
  const titles = Array.from(document.querySelectorAll('#tree .tree-title'));
  titles.find(n => n.textContent.includes('SettingsProfileSettings')).click();
  await new Promise(r => setTimeout(r, 700));
  return true;
})()`);

async function shot(name) {
  const result = await send('Page.captureScreenshot', { format: 'png' });
  const file = path.join(outDir, name);
  fs.writeFileSync(file, Buffer.from(result.data, 'base64'));
  console.log('wrote ' + file);
}

await shot('editor-settings.png');

await evaluate(`(() => {
  const rows = Array.from(document.querySelectorAll('.row'));
  const row = rows.find(r => r.textContent.includes('sfxLevel'));
  const input = row.querySelector('input.value.number');
  input.value = '4';
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`);
await new Promise(resolve => setTimeout(resolve, 400));
await shot('editor-changed.png');

await evaluate(`(() => {
  const titles = Array.from(document.querySelectorAll('#tree .tree-title'));
  titles.find(n => n.textContent.includes('SARC0015')).click();
  return true;
})()`);
await new Promise(resolve => setTimeout(resolve, 700));
await shot('editor-story.png');

socket.close();
edge.kill();
await new Promise(resolve => setTimeout(resolve, 500));
server.close();
try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }); } catch { /* edge still holds it */ }
