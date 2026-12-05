const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { setup } = require('./helpers');

const t = setup();
test.before(() => t.ready);
test.after(() => t.close());

test('TRUST_PROXY parsing', () => {
  assert.equal(t.trustProxySetting(undefined), 'loopback, uniquelocal');
  assert.equal(t.trustProxySetting(' '), 'loopback, uniquelocal');
  assert.equal(t.trustProxySetting('false'), false);
  assert.equal(t.trustProxySetting('TRUE'), 'loopback, uniquelocal');
  assert.equal(t.trustProxySetting('true'), 'loopback, uniquelocal');
  assert.equal(t.trustProxySetting('2'), 2);
  assert.equal(t.trustProxySetting('10.0.0.0/8, 203.0.113.5'), '10.0.0.0/8, 203.0.113.5');
});

test('by default only local/private proxies are trusted', () => {
  const trust = t.app.get('trust proxy fn');
  assert.equal(trust('127.0.0.1', 0), true);
  assert.equal(trust('::ffff:127.0.0.1', 0), true);
  assert.equal(trust('172.17.0.1', 0), true);
  assert.equal(trust('192.168.1.10', 0), true);
  assert.equal(trust('203.0.113.7', 0), false);
});

function startServer(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classcards-cfg-'));
  try {
    return spawnSync(process.execPath, ['-e', 'require("./server.js")'], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, DB_PATH: path.join(dir, 't.db'), SESSION_SECRET: '', ...env },
      encoding: 'utf8',
      timeout: 15000,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('refuses to start in production without SESSION_SECRET', () => {
  const r = startServer({ NODE_ENV: 'production' });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /SESSION_SECRET is not set/);
});

test('outside production a missing SESSION_SECRET only warns', () => {
  const r = startServer({ NODE_ENV: 'development' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /SESSION_SECRET not set/);
});
