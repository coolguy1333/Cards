// Shared test setup: a throwaway database and a server on a random port.
// Call setup(env) before anything requires server.js.
const fs = require('fs');
const os = require('os');
const path = require('path');

function setup(env = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classcards-test-'));
  Object.assign(process.env, {
    DB_PATH: path.join(dir, 'test.db'), SESSION_SECRET: 'test-secret', NODE_ENV: 'test', DEV_LOGIN: '1',
    BASE_URL: 'http://localhost:3000', GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '',
  }, env);
  const mod = require('../server.js');
  let server, base;
  const ready = new Promise(resolve => {
    server = mod.app.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; resolve(); });
  });
  const close = () => new Promise(r => server.close(() => { mod.db.close(); fs.rmSync(dir, { recursive: true, force: true }); r(); }));
  return { ...mod, ready, close, url: p => base + p, dir };
}

// A minimal cookie jar around fetch.
class Client {
  constructor(t, headers = {}) { this.t = t; this.jar = new Map(); this.headers = headers; }
  cookieHeader() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  store(res) {
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const name = pair.slice(0, i).trim();
      const value = pair.slice(i + 1).trim();
      if (!value || /expires=Thu, 01 Jan 1970/i.test(c) || /max-age=0\b/i.test(c)) this.jar.delete(name);
      else this.jar.set(name, value);
    }
  }
  async fetch(p, opts = {}) {
    const headers = { ...this.headers, ...(opts.headers || {}) };
    if (this.jar.size) headers.cookie = this.cookieHeader();
    if (opts.json !== undefined) { headers['content-type'] = 'application/json'; opts.body = JSON.stringify(opts.json); }
    const res = await fetch(this.t.url(p), { ...opts, headers, redirect: 'manual' });
    this.store(res);
    return res;
  }
  async json(p, opts) { const res = await this.fetch(p, opts); return { res, body: await res.json().catch(() => null) }; }
  async signIn() { const res = await this.fetch('/auth/dev'); if (res.status !== 302) throw new Error(`dev sign-in ${res.status}`); return this; }
}

// Signs a cookie-session value the way cookie-session does (keygrip over "name=value").
function signedSessionCookie(name, data, secret = 'test-secret') {
  const Keygrip = require('keygrip');
  const value = Buffer.from(JSON.stringify(data)).toString('base64');
  return { value, sig: new Keygrip([secret]).sign(`${name}=${value}`) };
}

module.exports = { setup, Client, signedSessionCookie };
