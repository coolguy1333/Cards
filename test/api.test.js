const test = require('node:test');
const assert = require('node:assert/strict');
const { setup, mcpCall, TOKEN } = require('./helpers');

const t = setup();
test.before(() => t.ready);
test.after(() => t.close());

const get = async p => { const res = await fetch(t.url(p)); return { res, body: await res.json().catch(() => null) }; };
const rpc = (body, token = TOKEN) => fetch(t.url('/mcp'), {
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
});

test('sign-in is gone and the site cannot be changed from the web', async () => {
  for (const p of ['/auth/google', '/auth/dev', '/api/me', '/api/export']) assert.equal((await fetch(t.url(p), { redirect: 'manual' })).status, 404, p);
  for (const [method, p] of [['POST', '/api/classes'], ['POST', '/api/layouts'], ['POST', '/api/classes/1/cards'], ['PUT', '/api/cards/1'], ['DELETE', '/api/cards/1']]) {
    const res = await fetch(t.url(p), { method, headers: { 'content-type': 'application/json' }, body: method === 'DELETE' ? undefined : '{}' });
    assert.equal(res.status, 404, `${method} ${p}`);
  }
  const html = await (await fetch(t.url('/'))).text();
  assert.doesNotMatch(html, /Sign in|google/i);
  assert.match(html, /id="homeGrid"/);
});

test('anyone can read the built-in APUSH cards', async () => {
  const { body: classes } = await get('/api/classes');
  const apush = classes.find(c => c.name === 'APUSH');
  assert.equal(apush.cardCount, 219);
  const { res, body } = await get(`/api/classes/${apush.id}/cards?limit=100`);
  assert.equal(body.length, 100);
  assert.ok(res.headers.get('x-next-after'));
  assert.equal((await get('/api/layouts')).body.length >= 5, true);
});

test('/mcp needs the token', async () => {
  const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  assert.equal((await rpc(body, null)).status, 401);
  assert.equal((await rpc(body, 'x'.repeat(40))).status, 401);
  assert.equal((await fetch(t.url('/mcp'), { method: 'GET', headers: { authorization: `Bearer ${TOKEN}` } })).status, 405);
  const ok = await rpc(body);
  assert.equal(ok.status, 200);
  const { result } = await ok.json();
  assert.deepEqual(result.tools.map(x => x.name).sort(),
    ['add_cards', 'create_class', 'create_layout', 'delete_card', 'get_cards', 'list_classes', 'list_layouts', 'search_cards', 'update_card', 'update_class']);
});

test('update_class renames a class and recolors it', async () => {
  const made = (await mcpCall(t, 'create_class', { name: 'Temp Class', layout: 2 })).data;
  const { data } = await mcpCall(t, 'update_class', { class: made.id, name: 'TMP', color: '#112233' });
  assert.deepEqual(data, { id: made.id, name: 'TMP', color: '#112233' });
  const list = (await mcpCall(t, 'list_classes', {})).data;
  assert.ok(list.some(c => c.id === made.id && c.name === 'TMP' && c.color === '#112233'));
});

test('MCP handshake', async () => {
  const init = await (await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } })).json();
  assert.equal(init.result.serverInfo.name, 'classcards');
  assert.ok(init.result.capabilities.tools);
  assert.equal((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);
  const bad = await (await rpc({ jsonrpc: '2.0', id: 2, method: 'nope' })).json();
  assert.equal(bad.error.code, -32601);
});

test('read previous cards: APUSH is shown as markup the new cards can copy', async () => {
  const { data } = await mcpCall(t, 'get_cards', { class: 'apush', limit: 3, filters: { period: 1 } });
  assert.equal(data.class.name, 'APUSH');
  assert.equal(data.cards.length, 3);
  assert.deepEqual(data.layout_fields.map(f => f.key), ['period', 'module', 'term', 'date', 'theme', 'body']);
  assert.match(data.cards[0].fields.body, /\*\*.+\*\*.*!!.+!!.*__.+__/s);
  assert.doesNotMatch(data.cards[0].fields.body, /<span/);
  const next = await mcpCall(t, 'get_cards', { class: 'APUSH', limit: 3, after: data.next_after });
  assert.ok(next.data.cards[0].id > data.cards[2].id);
  const found = await mcpCall(t, 'search_cards', { query: 'mesoamerican' });
  assert.ok(found.data.count >= 1);
  assert.equal(found.data.cards[0].class, 'APUSH');
});

test('create a layout, a class and cards, and the public site shows them', async () => {
  const lay = (await mcpCall(t, 'create_layout', { name: 'Spanish', fields: [
    { label: 'Unit', type: 'number', place: 'sub', group: true },
    { label: 'Word', type: 'text', place: 'front' },
    { label: 'Meaning', type: 'long', place: 'back' },
  ] })).data;
  assert.deepEqual(lay.fields.map(f => f.key), ['unit', 'word', 'meaning']);
  const cls = (await mcpCall(t, 'create_class', { name: 'Spanish 2', color: '#00897b', layout: 'Spanish' })).data;
  const add = (await mcpCall(t, 'add_cards', { class: 'Spanish 2', cards: [
    { unit: 1, word: 'hola', meaning: '**hello**' },
    { Unit: 1, Word: 'adiós', meaning: 'goodbye' },
    { unit: 1, word: 'hola', meaning: '**hello**' },
  ] })).data;
  assert.equal(add.added, 2);
  assert.equal(add.skipped_duplicates, 1);
  const { body } = await get(`/api/classes/${cls.id}/cards`);
  assert.deepEqual(body.map(c => c.fields.word), ['hola', 'adiós']);
  assert.equal(body[0].isHtml, false);
  const classes = (await get('/api/classes')).body;
  assert.equal(classes.find(c => c.id === cls.id).cardCount, 2);
});

test('bad cards are rejected whole; html is never stored as html', async () => {
  const r = await mcpCall(t, 'add_cards', { class: 'Spanish 2', cards: [{ unit: 2, word: 'ok' }, { unit: 'x', word: 'bad' }] });
  assert.equal(r.isError, true);
  assert.match(r.text, /Card 2/);
  assert.equal((await mcpCall(t, 'get_cards', { class: 'Spanish 2' })).data.cards.length, 2);
  const xss = (await mcpCall(t, 'add_cards', { class: 'Spanish 2', cards: [{ unit: 3, word: '<img src=x onerror=1>', meaning: '<b>x</b>' }] })).data;
  const { body } = await get(`/api/classes/${(await mcpCall(t, 'list_classes')).data.find(c => c.name === 'Spanish 2').id}/cards`);
  assert.equal(body.find(c => c.id === xss.ids[0]).isHtml, false);
  assert.equal((await mcpCall(t, 'add_cards', { class: 'Nope', cards: [{ word: 'x' }] })).isError, true);
});

test('update and delete', async () => {
  const id = (await mcpCall(t, 'search_cards', { query: 'hola' })).data.cards[0].id;
  const up = (await mcpCall(t, 'update_card', { id, fields: { meaning: 'hi' } })).data;
  assert.equal(up.fields.meaning, 'hi');
  assert.equal(up.fields.word, 'hola');
  assert.deepEqual((await mcpCall(t, 'delete_card', { id })).data, { deleted: id });
  assert.equal((await mcpCall(t, 'delete_card', { id })).isError, true);
  // editing a built-in card keeps it readable
  const apush = (await mcpCall(t, 'get_cards', { class: 'APUSH', limit: 1 })).data.cards[0];
  const edited = (await mcpCall(t, 'update_card', { id: apush.id, fields: { theme: 'Test' } })).data;
  assert.equal(edited.fields.theme, 'Test');
  assert.equal(edited.fields.body, apush.fields.body);
});
