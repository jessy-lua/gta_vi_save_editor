// Minimal client for the local IDA MCP server (http://127.0.0.1:8737/mcp).
// Usage:
//   node tools/ida-client.mjs list
//   node tools/ida-client.mjs call <toolName> '<json-args>'
import { request } from 'node:http';
import { readFileSync } from 'node:fs';

const ENDPOINT = process.env.IDA_MCP_URL || 'http://127.0.0.1:8737/mcp';

function post(body, sessionId) {
  return new Promise((resolve, reject) => {
    const u = new URL(ENDPOINT);
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (sessionId) headers['Mcp-Session-Id'] = sessionId;
    const req = request(
      { hostname: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers },
      res => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', c => { raw += c; });
        res.on('end', () => {
          let body;
          try { body = JSON.parse(raw); } catch { body = raw; }
          resolve({ body, sessionId: res.headers['mcp-session-id'] || sessionId });
        });
      },
    );
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

export async function connect() {
  const init = await post({
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'gta-save-editor', version: '1.0' },
    },
  });
  const sid = init.sessionId;
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, sid);
  return sid;
}

export async function call(sid, name, args) {
  const res = await post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args || {} } }, sid);
  return res.body;
}

export function textOf(body) {
  if (!body || !body.result) return JSON.stringify(body);
  const content = body.result.content || [];
  return content.map(c => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
}

if (process.argv[1] && process.argv[1].endsWith('ida-client.mjs')) {
  const [, , cmd, ...rest] = process.argv;
  const sid = await connect();
  if (cmd === 'list') {
    const r = await post({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }, sid);
    for (const t of r.body.result.tools) {
      console.log(`${t.name} :: ${(t.description || '').split('\n')[0]}`);
      console.log(`   params: ${Object.keys(t.inputSchema?.properties || {}).join(', ')}`);
    }
  } else if (cmd === 'schema') {
    const r = await post({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }, sid);
    const t = r.body.result.tools.find(x => x.name === rest[0]);
    console.log(JSON.stringify(t, null, 2));
  } else if (cmd === 'call') {
    const args = rest[1] ? JSON.parse(rest[1]) : {};
    const body = await call(sid, rest[0], args);
    console.log(textOf(body));
  } else if (cmd === 'py') {
    const code = readFileSync(rest[0], 'utf8');
    const body = await call(sid, 'execute_python', { code });
    console.log(textOf(body));
  }
}
