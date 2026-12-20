// The MCP connector: a minimal "streamable HTTP" MCP server (stateless JSON-RPC over POST /mcp).
// It is the only way to add or change cards. Every request needs `Authorization: Bearer <MCP_TOKEN>`.
const crypto = require('crypto');
const express = require('express');

const PROTOCOL = '2025-06-18';
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const TYPES = ['text', 'long', 'number', 'date'];
const PLACES = ['front', 'sub', 'meta', 'back'];
const MAX_CARDS_PER_CALL = 200;
const str = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').trim().slice(0, max);

// Built-in cards store HTML spans; show them as the same markup that new cards are written in.
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
function htmlToMarkup(html) {
  return String(html)
    .replace(/<span class="b">([\s\S]*?)<\/span>/g, '**$1**')
    .replace(/<span class="r">([\s\S]*?)<\/span>/g, '!!$1!!')
    .replace(/<span class="p">([\s\S]*?)<\/span>/g, '__$1__')
    .replace(/<[^>]+>/g, '')
    .replace(/&(?:amp|lt|gt|quot|#39);/g, m => ENTITIES[m]);
}

const sameToken = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest();
  const y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};

const FIELD_HELP = 'Long text fields (and only those) support color markup: **key term** = blue, !!core fact!! = red, __significance__ = purple.';

const TOOLS = [
  {
    name: 'list_classes',
    description: 'List every class (course) with its id, name, card count and layout. Start here.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_layouts',
    description: 'List card layouts: the fields each card has. Card fields are given by field key. ' + FIELD_HELP,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_cards',
    description: 'Read the cards of one class (for example "APUSH"), in order, with the class layout. Use it to see how existing cards are written before making new ones. Long cards lists come in pages: pass next_after back as "after".',
    inputSchema: {
      type: 'object',
      properties: {
        class: { type: ['string', 'integer'], description: 'Class id or name (e.g. "APUSH")' },
        filters: { type: 'object', description: 'Optional: only cards whose field equals the value, e.g. {"period": 3}', additionalProperties: true },
        limit: { type: 'integer', minimum: 1, maximum: 500, description: 'Default 100' },
        after: { type: 'integer', description: 'Card id to continue after (next_after of the last page)' },
      },
      required: ['class'],
    },
  },
  {
    name: 'search_cards',
    description: 'Search card text (any field) across all classes, or within one class.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        class: { type: ['string', 'integer'], description: 'Optional class id or name' },
        limit: { type: 'integer', minimum: 1, maximum: 200, description: 'Default 25' },
      },
      required: ['query'],
    },
  },
  {
    name: 'create_layout',
    description: 'Make a new card layout. Each field: {label, type: text|long|number|date, place: front|sub|meta|back, group?: true}. front = big title, sub = small line under it, meta = "Label: value" line on the back, back = main text on the back. At least one front field. group makes sections and a filter (number/text fields, up to 3). ' + FIELD_HELP,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        fields: {
          type: 'array', minItems: 1, maxItems: 12,
          items: {
            type: 'object',
            properties: {
              label: { type: 'string' },
              type: { type: 'string', enum: TYPES },
              place: { type: 'string', enum: PLACES },
              group: { type: 'boolean' },
            },
            required: ['label'],
          },
        },
      },
      required: ['name', 'fields'],
    },
  },
  {
    name: 'create_class',
    description: 'Make a new class (course) that uses a layout. Reusing the layout of an existing class (e.g. APUSH) is fine.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        color: { type: 'string', description: 'Hex color like #2962ff' },
        layout: { type: ['string', 'integer'], description: 'Layout id or name (see list_layouts)' },
      },
      required: ['name', 'layout'],
    },
  },
  {
    name: 'update_class',
    description: 'Rename a class and/or change its color (fields you leave out stay as they are).',
    inputSchema: {
      type: 'object',
      properties: {
        class: { type: ['string', 'integer'], description: 'Class id or name' },
        name: { type: 'string' },
        color: { type: 'string', description: 'Hex color like #2962ff' },
      },
      required: ['class'],
    },
  },
  {
    name: 'add_cards',
    description: `Add cards to a class (up to ${MAX_CARDS_PER_CALL} per call). Each card is an object keyed by the class layout's field keys (see get_cards / list_layouts). ${FIELD_HELP} Cards that are exact duplicates of one already in the class are skipped.`,
    inputSchema: {
      type: 'object',
      properties: {
        class: { type: ['string', 'integer'], description: 'Class id or name' },
        cards: { type: 'array', minItems: 1, maxItems: MAX_CARDS_PER_CALL, items: { type: 'object', additionalProperties: true } },
      },
      required: ['class', 'cards'],
    },
  },
  {
    name: 'update_card',
    description: 'Change the fields of one existing card (fields you leave out stay as they are). Built-in APUSH cards can be changed too; the edited card becomes plain markup text.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'integer' }, fields: { type: 'object', additionalProperties: true } },
      required: ['id', 'fields'],
    },
  },
  {
    name: 'delete_card',
    description: 'Delete one card by id.',
    inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] },
  },
];

function createMcp({ db, token }) {
  const router = express.Router();

  const layoutFields = classId => JSON.parse(db.prepare(
    'SELECT l.fields FROM classes c JOIN layouts l ON l.id = c.layout_id WHERE c.id = ?').get(classId).fields);
  const findBy = (table, ref) => {
    if (typeof ref === 'number' || /^\d+$/.test(String(ref))) {
      const r = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(Number(ref));
      if (r) return r;
    }
    const name = String(ref ?? '').trim();
    if (!name) return null;
    const exact = db.prepare(`SELECT * FROM ${table} WHERE name = ? COLLATE NOCASE ORDER BY id LIMIT 1`).get(name);
    if (exact) return exact;
    const part = db.prepare(`SELECT * FROM ${table} WHERE name LIKE ? ESCAPE '\\' ORDER BY id LIMIT 2`)
      .all(`%${name.replace(/[\\%_]/g, '\\$&')}%`);
    return part.length === 1 ? part[0] : null; // a partial name has to be unambiguous
  };
  const classOrThrow = ref => {
    const c = findBy('classes', ref);
    if (!c) throw new Error(`No class "${ref}". Use list_classes.`);
    return c;
  };

  // Card values as the connector shows them: HTML of built-in cards turned into the markup.
  const showCard = (row, fields = layoutFields(row.class_id)) => {
    const f = JSON.parse(row.fields);
    if (row.is_html) for (const def of fields) if (def.type === 'long' && typeof f[def.key] === 'string') f[def.key] = htmlToMarkup(f[def.key]);
    return { id: row.id, class_id: row.class_id, fields: f };
  };

  function cleanCard(input, defs) {
    const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const out = {};
    for (const f of defs) {
      // accept the field key or its label (case-insensitive)
      let v = src[f.key];
      if (v === undefined) {
        const k = Object.keys(src).find(k2 => k2.toLowerCase() === f.label.toLowerCase());
        if (k) v = src[k];
      }
      if (f.type === 'number') {
        if (v === '' || v == null) { out[f.key] = null; continue; }
        const n = Number(v);
        if (!Number.isInteger(n) || n < 0 || n > 99999) throw new Error(`${f.label} must be a whole number.`);
        out[f.key] = n;
      } else {
        out[f.key] = str(v, f.type === 'long' ? 4000 : 200);
      }
    }
    const first = defs.find(f => f.place === 'front');
    if (out[first.key] == null || out[first.key] === '') throw new Error(`${first.label} is required.`);
    return out;
  }

  const handlers = {
    list_classes() {
      return db.prepare('SELECT c.*, l.name AS layout_name FROM classes c JOIN layouts l ON l.id = c.layout_id ORDER BY c.name COLLATE NOCASE')
        .all().map(c => ({
          id: c.id, name: c.name, color: c.color, layout_id: c.layout_id, layout: c.layout_name,
          card_count: db.prepare('SELECT COUNT(*) AS n FROM cards WHERE class_id = ?').get(c.id).n,
        }));
    },
    list_layouts() {
      return db.prepare('SELECT * FROM layouts ORDER BY id').all().map(l => ({ id: l.id, name: l.name, fields: JSON.parse(l.fields) }));
    },
    get_cards({ class: ref, filters, limit, after }) {
      const cls = classOrThrow(ref);
      const defs = layoutFields(cls.id);
      const lim = Math.min(500, Math.max(1, Number.isInteger(limit) ? limit : 100));
      const match = filters && typeof filters === 'object' ? Object.entries(filters) : [];
      const out = [];
      let next = null;
      const rows = db.prepare('SELECT * FROM cards WHERE class_id = ? AND id > ? ORDER BY id').iterate(cls.id, Number.isInteger(after) ? after : 0);
      for (const row of rows) {
        const c = showCard(row, defs);
        if (match.some(([k, v]) => String(c.fields[k] ?? '') !== String(v))) continue;
        if (out.length >= lim) { next = out[out.length - 1].id; break; }
        out.push(c);
      }
      return { class: { id: cls.id, name: cls.name }, layout_fields: defs, cards: out, next_after: next };
    },
    search_cards({ query, class: ref, limit }) {
      const q = String(query ?? '').trim().toLowerCase();
      if (!q) throw new Error('query is required.');
      const lim = Math.min(200, Math.max(1, Number.isInteger(limit) ? limit : 25));
      const cls = ref != null && ref !== '' ? classOrThrow(ref) : null;
      const rows = cls
        ? db.prepare('SELECT * FROM cards WHERE class_id = ? ORDER BY id').iterate(cls.id)
        : db.prepare('SELECT * FROM cards ORDER BY id').iterate();
      const names = new Map(db.prepare('SELECT id, name FROM classes').all().map(c => [c.id, c.name]));
      const cache = new Map();
      const results = [];
      for (const row of rows) {
        if (!cache.has(row.class_id)) cache.set(row.class_id, layoutFields(row.class_id));
        const c = showCard(row, cache.get(row.class_id));
        if (!Object.values(c.fields).some(v => String(v ?? '').toLowerCase().includes(q))) continue;
        results.push({ ...c, class: names.get(row.class_id) });
        if (results.length >= lim) break;
      }
      return { count: results.length, cards: results };
    },
    create_layout({ name, fields }) {
      const nm = str(name, 60);
      if (!nm) throw new Error('Layout name is required.');
      if (!Array.isArray(fields) || fields.length < 1 || fields.length > 12) throw new Error('A layout needs 1–12 fields.');
      const used = new Set();
      const out = fields.map(f => {
        const label = str(f?.label, 40);
        if (!label) throw new Error('Every field needs a label.');
        const type = TYPES.includes(f.type) ? f.type : 'text';
        const place = PLACES.includes(f.place) ? f.place : 'back';
        let key = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'field';
        const base = key;
        for (let i = 2; used.has(key); i++) key = `${base}_${i}`;
        used.add(key);
        const o = { key, label, type, place };
        if (f.group && (type === 'number' || type === 'text')) o.group = true;
        return o;
      });
      if (!out.some(f => f.place === 'front')) throw new Error('At least one field has to go on the front.');
      if (out.filter(f => f.group).length > 3) throw new Error('Up to 3 fields can be used for sections.');
      const id = db.prepare('INSERT INTO layouts (owner_id, name, fields) VALUES (NULL, ?, ?)').run(nm, JSON.stringify(out)).lastInsertRowid;
      return { id: Number(id), name: nm, fields: out };
    },
    create_class({ name, color, layout }) {
      const nm = str(name, 60);
      if (!nm) throw new Error('Class name is required.');
      const lay = findBy('layouts', layout);
      if (!lay) throw new Error(`No layout "${layout}". Use list_layouts.`);
      const col = COLOR_RE.test(color || '') ? color.toLowerCase() : '#2962ff';
      const id = db.prepare('INSERT INTO classes (owner_id, name, color, layout_id) VALUES (NULL, ?, ?, ?)').run(nm, col, lay.id).lastInsertRowid;
      return { id: Number(id), name: nm, color: col, layout_id: lay.id, layout_fields: JSON.parse(lay.fields) };
    },
    update_class({ class: ref, name, color }) {
      const cls = classOrThrow(ref);
      const nm = name === undefined ? cls.name : str(name, 60);
      if (!nm) throw new Error('Class name cannot be empty.');
      const col = color === undefined ? cls.color : (COLOR_RE.test(color) ? color.toLowerCase() : null);
      if (!col) throw new Error('color must be a hex color like #2962ff.');
      db.prepare('UPDATE classes SET name = ?, color = ? WHERE id = ?').run(nm, col, cls.id);
      return { id: cls.id, name: nm, color: col };
    },
    add_cards({ class: ref, cards }) {
      const cls = classOrThrow(ref);
      if (!Array.isArray(cards) || !cards.length) throw new Error('cards must be a non-empty list.');
      if (cards.length > MAX_CARDS_PER_CALL) throw new Error(`At most ${MAX_CARDS_PER_CALL} cards per call.`);
      const defs = layoutFields(cls.id);
      const cleaned = cards.map((c, i) => {
        try { return cleanCard(c, defs); } catch (e) { throw new Error(`Card ${i + 1}: ${e.message} Nothing was added.`); }
      });
      const seen = new Set(db.prepare('SELECT fields FROM cards WHERE class_id = ?').all(cls.id).map(r => JSON.stringify(JSON.parse(r.fields))));
      const ins = db.prepare('INSERT INTO cards (class_id, owner_id, fields, is_html) VALUES (?, NULL, ?, 0)');
      const ids = [];
      let skipped = 0;
      db.transaction(() => {
        for (const f of cleaned) {
          const json = JSON.stringify(f);
          if (seen.has(json)) { skipped++; continue; }
          seen.add(json);
          ids.push(Number(ins.run(cls.id, json).lastInsertRowid));
        }
      })();
      return { class: cls.name, added: ids.length, skipped_duplicates: skipped, ids };
    },
    update_card({ id, fields }) {
      const row = db.prepare('SELECT * FROM cards WHERE id = ?').get(Number(id));
      if (!row) throw new Error(`No card ${id}.`);
      const defs = layoutFields(row.class_id);
      const merged = { ...showCard(row, defs).fields, ...(fields && typeof fields === 'object' ? fields : {}) };
      const clean = cleanCard(merged, defs);
      db.prepare(`UPDATE cards SET fields = ?, is_html = 0, updated_at = datetime('now') WHERE id = ?`).run(JSON.stringify(clean), row.id);
      return showCard(db.prepare('SELECT * FROM cards WHERE id = ?').get(row.id), defs);
    },
    delete_card({ id }) {
      const info = db.prepare('DELETE FROM cards WHERE id = ?').run(Number(id));
      if (!info.changes) throw new Error(`No card ${id}.`);
      return { deleted: Number(id) };
    },
  };

  const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

  function dispatch(msg) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'Invalid request');
    const isNotification = msg.id === undefined;
    const reply = result => (isNotification ? null : { jsonrpc: '2.0', id: msg.id, result });
    switch (msg.method) {
      case 'initialize':
        return reply({
          protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : PROTOCOL,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'classcards', version: require('./package.json').version },
          instructions: 'ClassCards flashcards. Read existing cards with list_classes / get_cards / search_cards to copy their style, then add_cards. Card fields use the class layout keys.',
        });
      case 'ping': return reply({});
      case 'tools/list': return reply({ tools: TOOLS });
      case 'tools/call': {
        const name = msg.params?.name;
        const fn = Object.hasOwn(handlers, name) ? handlers[name] : null;
        if (!fn) return isNotification ? null : rpcError(msg.id, -32602, `Unknown tool: ${name}`);
        try {
          const data = fn(msg.params?.arguments && typeof msg.params.arguments === 'object' ? msg.params.arguments : {});
          return reply({ content: [{ type: 'text', text: JSON.stringify(data, null, 1) }] });
        } catch (e) {
          return reply({ isError: true, content: [{ type: 'text', text: e.message }] });
        }
      }
      default:
        return isNotification ? null : rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
    }
  }

  router.use((req, res, next) => {
    if (!token) return res.status(503).json({ error: 'The MCP connector is not set up on this server (MCP_TOKEN).' });
    const m = /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '');
    if (!m || !sameToken(m[1].trim(), token)) {
      res.set('WWW-Authenticate', 'Bearer realm="classcards"');
      return res.status(401).json({ error: 'Unauthorized.' });
    }
    next();
  });
  router.get('/', (req, res) => res.status(405).set('Allow', 'POST').json({ error: 'Use POST.' }));
  router.delete('/', (req, res) => res.status(405).set('Allow', 'POST').json({ error: 'Use POST.' }));
  router.post('/', express.json({ limit: '1mb' }), (req, res) => {
    const body = req.body;
    if (Array.isArray(body)) {
      const out = body.map(dispatch).filter(Boolean);
      return out.length ? res.json(out) : res.status(202).end();
    }
    const out = dispatch(body);
    return out ? res.json(out) : res.status(202).end();
  });
  return router;
}

module.exports = { createMcp, htmlToMarkup };
