const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, Client, signedSessionCookie } = require('./helpers');

const t = setup({ BASE_URL: 'https://cards.example.test' });
test.before(() => t.ready);
test.after(() => t.close());
const httpsClient = () => new Client(t, { 'x-forwarded-proto': 'https' });

test('https sites use a __Host- session cookie', async () => {
  assert.equal(t.SESSION_COOKIE, '__Host-classcards_session');
  const c = httpsClient();
  const res = await c.fetch('/auth/dev');
  const set = res.headers.getSetCookie().find(x => x.startsWith('__Host-classcards_session='));
  assert.ok(set, 'new cookie issued');
  assert.match(set, /; path=\//i);
  assert.match(set, /; secure/i);
  assert.match(set, /; httponly/i);
  assert.doesNotMatch(set, /domain=/i);
  assert.ok((await c.json('/api/me')).body.user);
});

test('an old classcards_session cookie is moved to the new name without signing out', async () => {
  await httpsClient().signIn();
  const uid = t.db.prepare(`SELECT id FROM users WHERE google_id = 'dev-user'`).get().id;
  const { value, sig } = signedSessionCookie('classcards_session', { userId: uid });
  const c = httpsClient();
  c.jar.set('classcards_session', value);
  c.jar.set('classcards_session.sig', sig);
  const { res, body } = await c.json('/api/me');
  assert.equal(body.user.id, uid, 'still signed in');
  const set = res.headers.getSetCookie();
  assert.ok(set.some(x => x.startsWith('__Host-classcards_session=') && !/expires=Thu, 01 Jan 1970/i.test(x)), 'reissued under new name');
  assert.ok(set.some(x => x.startsWith('classcards_session=;') && /expires=Thu, 01 Jan 1970/i.test(x)), 'old cookie cleared');
  assert.equal(c.jar.has('classcards_session'), false);
  assert.ok(c.jar.has('__Host-classcards_session'));
  assert.equal((await c.json('/api/me')).body.user.id, uid, 'new cookie alone works');
});

test('a forged old cookie is ignored', async () => {
  const { value } = signedSessionCookie('classcards_session', { userId: 1 });
  const { sig } = signedSessionCookie('classcards_session', { userId: 1 }, 'wrong-secret');
  const c = httpsClient();
  c.jar.set('classcards_session', value);
  c.jar.set('classcards_session.sig', sig);
  assert.equal((await c.json('/api/me')).body.user, null);
});

test('an old cookie does not replace a newer session', async () => {
  const c = await httpsClient().signIn();
  const me = (await c.json('/api/me')).body.user;
  const { value, sig } = signedSessionCookie('classcards_session', { userId: 999 });
  c.jar.set('classcards_session', value);
  c.jar.set('classcards_session.sig', sig);
  assert.equal((await c.json('/api/me')).body.user.id, me.id);
  assert.equal(c.jar.has('classcards_session'), false);
});
