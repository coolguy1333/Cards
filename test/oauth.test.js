const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { setup, Client } = require('./helpers');

const t = setup({ GOOGLE_CLIENT_ID: 'client-id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'secret', DEV_LOGIN: '0' });
test.before(() => t.ready);
test.after(() => t.close());

let lastGetToken;
let idPayload = {};
t.oauth.getToken = async opts => { lastGetToken = opts; return { tokens: { id_token: 'fake' } }; };
t.oauth.verifyIdToken = async () => ({ getPayload: () => idPayload });

async function start(c) {
  const res = await c.fetch('/auth/google');
  assert.equal(res.status, 302);
  return new URL(res.headers.get('location'));
}

test('the Google redirect carries state, a nonce and an S256 PKCE challenge', async () => {
  const loc = await start(new Client(t));
  assert.equal(loc.hostname, 'accounts.google.com');
  const q = loc.searchParams;
  assert.match(q.get('state'), /^[0-9a-f]{32}$/);
  assert.match(q.get('nonce'), /^[0-9a-f]{32}$/);
  assert.equal(q.get('code_challenge_method'), 'S256');
  assert.match(q.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(q.get('response_type'), 'code');
});

test('the callback sends the code verifier and checks the nonce', async () => {
  const c = new Client(t);
  const q = (await start(c)).searchParams;
  idPayload = { sub: 'g-1', email: 'a@example.com', email_verified: true, name: 'A', nonce: q.get('nonce') };
  const res = await c.fetch(`/auth/google/callback?code=abc&state=${q.get('state')}`);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), '/');
  assert.equal(lastGetToken.code, 'abc');
  const challenge = crypto.createHash('sha256').update(lastGetToken.codeVerifier).digest('base64url');
  assert.equal(challenge, q.get('code_challenge'));
  assert.equal((await c.json('/api/me')).body.user.email, 'a@example.com');
  // The pending sign-in is single use.
  assert.equal((await c.fetch(`/auth/google/callback?code=abc&state=${q.get('state')}`)).status, 400);
});

test('a wrong nonce, wrong state or missing session is refused', async () => {
  let c = new Client(t);
  let q = (await start(c)).searchParams;
  idPayload = { sub: 'g-2', email: 'b@example.com', email_verified: true, nonce: 'not-the-nonce' };
  assert.equal((await c.fetch(`/auth/google/callback?code=abc&state=${q.get('state')}`)).status, 400);
  assert.equal((await c.json('/api/me')).body.user, null);

  c = new Client(t);
  q = (await start(c)).searchParams;
  idPayload = { sub: 'g-2', email: 'b@example.com', email_verified: true, nonce: q.get('nonce') };
  assert.equal((await c.fetch('/auth/google/callback?code=abc&state=0123')).status, 400);

  assert.equal((await new Client(t).fetch(`/auth/google/callback?code=abc&state=${q.get('state')}`)).status, 400);
  // Cancelled at Google: back to the app as before.
  const cancel = await new Client(t).fetch('/auth/google/callback?error=access_denied');
  assert.equal(cancel.headers.get('location'), '/?login=cancelled');
});
