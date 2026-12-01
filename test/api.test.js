const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, Client } = require('./helpers');

const t = setup({ MAX_USER_STORAGE_MB: '0.05', WRITE_LIMIT_PER_MINUTE: '0' }); // ~52 kB quota, no rate limit here
test.before(() => t.ready);
test.after(() => t.close());

async function newClass(c, name = 'Bio') {
  const { body: layouts } = await c.json('/api/layouts');
  const layout = layouts.find(l => l.name === 'Term & Definition');
  const { res, body } = await c.json('/api/classes', { method: 'POST', json: { name, layoutId: layout.id } });
  assert.equal(res.status, 201);
  return body;
}

test('cards are paged by id with X-Next-After, response stays an array', async () => {
  const c = await new Client(t).signIn();
  const cls = await newClass(c, 'Paging');
  for (let i = 0; i < 7; i++) {
    const { res } = await c.json(`/api/classes/${cls.id}/cards`, { method: 'POST', json: { fields: { term: `T${i}`, def: 'd' } } });
    assert.equal(res.status, 201);
  }
  const all = [];
  let after = '';
  for (let pages = 0; ; pages++) {
    const { res, body } = await c.json(`/api/classes/${cls.id}/cards?limit=3${after ? `&after=${after}` : ''}`);
    assert.ok(Array.isArray(body));
    assert.ok(body.length <= 3);
    all.push(...body);
    after = res.headers.get('x-next-after');
    if (!after) { assert.equal(pages, 2); break; }
  }
  assert.deepEqual(all.map(x => x.fields.term), ['T0', 'T1', 'T2', 'T3', 'T4', 'T5', 'T6']);
  // No paging params: first page of up to 500, the same as the old full list for small classes.
  const { res, body } = await c.json(`/api/classes/${cls.id}/cards`);
  assert.equal(body.length, 7);
  assert.equal(res.headers.get('x-next-after'), null);
  // Out-of-range values are clamped rather than erroring.
  assert.equal((await c.json(`/api/classes/${cls.id}/cards?limit=0`)).body.length, 1);
  assert.equal((await c.json(`/api/classes/${cls.id}/cards?limit=99999`)).body.length, 7);
  assert.equal((await c.json(`/api/classes/${cls.id}/cards?after=abc`)).body.length, 7);
});

test('built-in APUSH class is paged too (219 cards)', async () => {
  const c = new Client(t);
  const { body: classes } = await c.json('/api/classes');
  const apush = classes.find(x => x.builtin && x.name === 'APUSH');
  const first = await c.fetch(`/api/classes/${apush.id}/cards?limit=100`);
  assert.equal((await first.json()).length, 100);
  const next = first.headers.get('x-next-after');
  const second = await c.fetch(`/api/classes/${apush.id}/cards?limit=100&after=${next}`);
  assert.equal((await second.json()).length, 100);
  const last = second.headers.get('x-next-after');
  const { body } = await c.json(`/api/classes/${apush.id}/cards?limit=100&after=${last}`);
  assert.equal(body.length, 19);
});

test('per-user storage cap blocks growth but allows shrinking and deleting', async () => {
  const c = await new Client(t).signIn();
  const cls = await newClass(c, 'Quota');
  const small = (await c.json(`/api/classes/${cls.id}/cards`, { method: 'POST', json: { fields: { term: 'S', def: 's' } } })).body;
  const big = 'x'.repeat(3900);
  const created = [];
  let last;
  for (let i = 0; i < 40; i++) {
    last = await c.json(`/api/classes/${cls.id}/cards`, { method: 'POST', json: { fields: { term: `Q${i}`, def: big } } });
    if (last.res.status !== 201) break;
    created.push(last.body);
  }
  assert.equal(last.res.status, 413);
  assert.match(last.body.error, /Storage limit reached/);
  const uid = (await c.json('/api/me')).body.user.id;
  assert.ok(t.usageOf(uid) <= t.MAX_USER_BYTES);
  // Growing an existing card past the cap is refused; shrinking or keeping its size is fine.
  const grow = await c.json(`/api/cards/${small.id}`, { method: 'PUT', json: { fields: { term: 'S', def: big } } });
  assert.equal(grow.res.status, 413);
  const same = await c.json(`/api/cards/${created[0].id}`, { method: 'PUT', json: { fields: { term: 'Q0', def: 'z'.repeat(3900) } } });
  assert.equal(same.res.status, 200);
  const shrink = await c.json(`/api/cards/${created[0].id}`, { method: 'PUT', json: { fields: { term: 'Q0', def: 'short' } } });
  assert.equal(shrink.res.status, 200);
  // Layouts count toward the cap too.
  const before = t.usageOf(uid);
  const lay = await c.json('/api/layouts', { method: 'POST', json: { name: 'Mine', fields: [{ label: 'Front', place: 'front' }] } });
  assert.equal(lay.res.status, 201);
  const row = t.db.prepare('SELECT name, fields FROM layouts WHERE id = ?').get(lay.body.id);
  assert.equal(t.usageOf(uid) - before, Buffer.byteLength(row.fields) + Buffer.byteLength(row.name));
  // Deleting frees space again.
  for (const x of created.slice(1)) assert.equal((await c.fetch(`/api/cards/${x.id}`, { method: 'DELETE' })).status, 200);
  const ok = await c.json(`/api/classes/${cls.id}/cards`, { method: 'POST', json: { fields: { term: 'again', def: big } } });
  assert.equal(ok.res.status, 201);
  // Leave the shared dev account empty for the other tests.
  assert.equal((await c.fetch(`/api/classes/${cls.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await c.fetch(`/api/layouts/${lay.body.id}`, { method: 'DELETE' })).status, 200);
});

test('export streams valid JSON across batches', async () => {
  const c = await new Client(t).signIn();
  const { body: me } = await c.json('/api/me');
  const cls = await newClass(c, 'Export');
  // Insert directly to get past one 500-card batch quickly (and around the quota).
  const ins = t.db.prepare('INSERT INTO cards (class_id, owner_id, fields, is_html) VALUES (?, ?, ?, 0)');
  t.db.transaction(() => { for (let i = 0; i < 1203; i++) ins.run(cls.id, me.user.id, JSON.stringify({ term: `E${i}`, def: 'd' })); })();
  const res = await c.fetch('/api/export');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  assert.match(res.headers.get('content-disposition'), /classcards-export\.json/);
  const data = JSON.parse(await res.text());
  assert.ok(data.exportedAt);
  assert.ok(Array.isArray(data.layouts));
  const exp = data.classes.find(x => x.name === 'Export');
  assert.equal(exp.cards.length, 1203);
  assert.equal(exp.cards[1202].term, 'E1202');
  assert.equal(exp.layout, 'Term & Definition');
  assert.equal(exp.builtin, false);
  // Classes with no cards still export with an empty list.
  await newClass(c, 'Empty');
  const again = JSON.parse(await (await c.fetch('/api/export')).text());
  assert.deepEqual(again.classes.find(x => x.name === 'Empty').cards, []);
  // Signed out: 401 as before.
  assert.equal((await new Client(t).fetch('/api/export')).status, 401);
});

test('sign-out ends every session of that account', async () => {
  const a = await new Client(t).signIn();
  const b = await new Client(t).signIn();
  assert.ok((await a.json('/api/me')).body.user);
  assert.ok((await b.json('/api/me')).body.user);
  assert.equal((await a.fetch('/auth/logout', { method: 'POST' })).status, 200);
  assert.equal((await a.json('/api/me')).body.user, null);
  assert.equal((await b.json('/api/me')).body.user, null, 'other device signed out too');
  await b.signIn();
  assert.ok((await b.json('/api/me')).body.user, 'signing in again works');
});

test('sessions from before session versions keep working', async () => {
  const { signedSessionCookie } = require('./helpers');
  await new Client(t).signIn();
  const uid = t.db.prepare(`SELECT id FROM users WHERE google_id = 'dev-user'`).get().id;
  t.db.prepare('UPDATE users SET session_version = 0 WHERE id = ?').run(uid);
  const { value, sig } = signedSessionCookie('classcards_session', { userId: uid });
  const c = new Client(t);
  c.jar.set('classcards_session', value);
  c.jar.set('classcards_session.sig', sig);
  assert.equal((await c.json('/api/me')).body.user.id, uid);
});

test('ALLOWED_DOMAINS empty keeps today\'s behavior', () => {
  assert.equal(t.isAllowed('anyone@example.com'), true);
});
