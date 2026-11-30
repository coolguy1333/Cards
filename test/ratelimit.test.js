const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, Client } = require('./helpers');

const t = setup({ WRITE_LIMIT_PER_MINUTE: '5', ALLOWED_DOMAINS: '@Localhost, school.org', ALLOWED_EMAILS: 'friend@gmail.com' });
test.before(() => t.ready);
test.after(() => t.close());

test('writes are rate limited per user; reads are not', async () => {
  const c = await new Client(t).signIn();
  const { body: layouts } = await c.json('/api/layouts');
  const statuses = [];
  for (let i = 0; i < 7; i++) {
    statuses.push((await c.fetch('/api/classes', { method: 'POST', json: { name: `C${i}`, layoutId: layouts[0].id } })).status);
  }
  assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429, 429]);
  const limited = await c.fetch('/api/classes', { method: 'POST', json: { name: 'x', layoutId: layouts[0].id } });
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  for (let i = 0; i < 10; i++) assert.equal((await c.fetch('/api/classes')).status, 200);
});

test('ALLOWED_DOMAINS allows whole email domains alongside ALLOWED_EMAILS', () => {
  assert.equal(t.isAllowed('dev@localhost'), true);
  assert.equal(t.isAllowed('Teacher@School.org'), true);
  assert.equal(t.isAllowed('friend@gmail.com'), true);
  assert.equal(t.isAllowed('stranger@gmail.com'), false);
  assert.equal(t.isAllowed('x@notschool.org'), false);
  assert.equal(t.isAllowed('x@school.org.evil.com'), false);
});
