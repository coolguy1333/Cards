// Shared test setup: a throwaway database and a server on a random port.
// Call setup(env) before anything requires server.js.
const fs = require('fs');
const os = require('os');
const path = require('path');

const TOKEN = 'test-token-0123456789abcdef0123456789abcdef';

function setup(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classcards-test-'));
  Object.assign(process.env, { DB_PATH: path.join(dir, 'test.db'), NODE_ENV: 'test', MCP_TOKEN: TOKEN, BASE_URL: 'http://localhost:3000' }, env);
  const mod = require('../server.js');
  let server, base;
  const ready = new Promise(resolve => {
    server = mod.app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
  const close = () => new Promise(r => server.close(() => { mod.db.close(); fs.rmSync(dir, { recursive: true, force: true }); r(); }));
  return { ...mod, ready, close, url: p => base + p, dir };
}

// Calls one MCP tool and returns { isError, text, data } (data = parsed JSON when it is JSON).
async function mcpCall(t, name, args = {}, token = TOKEN) {
  const res = await fetch(t.url('/mcp'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
  });
  if (!res.ok) return { status: res.status };
  const { result } = await res.json();
  const text = result.content[0].text;
  let data = null;
  try { data = JSON.parse(text); } catch { /* plain error text */ }
  return { status: 200, isError: !!result.isError, text, data };
}

module.exports = { setup, mcpCall, TOKEN };
