const path = require('path');
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch { /* no .env file — use real env vars */ }

const express = require('express');
const db = require('./db');
const { createMcp } = require('./mcp');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const BASE_URL = (process.env.BASE_URL || process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const MCP_TOKEN = String(process.env.MCP_TOKEN || '').trim();
const CARDS_PAGE_DEFAULT = 500;
const CARDS_PAGE_MAX = 1000;

if (MCP_TOKEN && MCP_TOKEN.length < 32) {
  throw new Error('MCP_TOKEN is too short. Use a long random string (openssl rand -hex 32).');
}
if (!MCP_TOKEN) console.warn('MCP_TOKEN not set — the /mcp connector is disabled, so no cards can be added.');

const app = express();
// Which proxies may set X-Forwarded-For/-Proto. The default trusts only proxies on this machine or a
// private network (local nginx, Docker bridge, a LAN Cloudflare Tunnel), so a client connecting
// directly can't fake its address. Accepts any Express value: true/false, a hop count, or a
// comma-separated list of names/IPs/CIDRs.
function trustProxySetting(v) {
  const s = String(v ?? '').trim();
  // WebManager passes TRUST_PROXY=true as a plain "behind a proxy" flag. Express's `true` trusts every
  // hop, so a client-sent X-Forwarded-For would win; treat it like the default (private proxies only).
  if (!s || /^true$/i.test(s)) return 'loopback, uniquelocal';
  if (/^false$/i.test(s)) return false;
  if (/^\d+$/.test(s)) return Number(s);
  return s;
}
app.set('trust proxy', trustProxySetting(process.env.TRUST_PROXY));
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
  });
  if (BASE_URL.startsWith('https://')) res.set('Strict-Transport-Security', 'max-age=15552000');
  if (req.path.startsWith('/api/') || req.path === '/mcp') res.set('Cache-Control', 'no-store');
  next();
});

// ---------- MCP connector (the only way to add or change cards) ----------
app.use('/mcp', createMcp({ db, token: MCP_TOKEN }));

// ---------- public, read-only API ----------
const outLayout = l => ({ id: l.id, name: l.name, fields: JSON.parse(l.fields) });
const outClass = c => ({
  id: c.id, name: c.name, color: c.color, layoutId: c.layout_id,
  cardCount: db.prepare('SELECT COUNT(*) AS n FROM cards WHERE class_id = ?').get(c.id).n,
});
const outCard = c => ({ id: c.id, classId: c.class_id, fields: JSON.parse(c.fields), isHtml: !!c.is_html });

app.get('/api/layouts', (req, res) => {
  res.json(db.prepare('SELECT * FROM layouts ORDER BY id').all().map(outLayout));
});
app.get('/api/classes', (req, res) => {
  res.json(db.prepare('SELECT * FROM classes ORDER BY name COLLATE NOCASE').all().map(outClass));
});

// Paged by card id: ?after=<last id seen>&limit=<1..1000>. The response is still a plain array;
// when there are more cards, the X-Next-After header holds the value to pass as ?after=.
const intParam = (v, def, min, max) => {
  const n = Number(v);
  return v == null || v === '' || !Number.isInteger(n) ? def : Math.min(max, Math.max(min, n));
};
app.get('/api/classes/:id/cards', (req, res) => {
  const cls = db.prepare('SELECT * FROM classes WHERE id = ?').get(Number(req.params.id));
  if (!cls) return res.status(404).json({ error: 'Class not found.' });
  const limit = intParam(req.query.limit, CARDS_PAGE_DEFAULT, 1, CARDS_PAGE_MAX);
  const after = intParam(req.query.after, 0, 0, Number.MAX_SAFE_INTEGER);
  const rows = db.prepare('SELECT * FROM cards WHERE class_id = ? AND id > ? ORDER BY id LIMIT ?').all(cls.id, after, limit + 1);
  if (rows.length > limit) {
    rows.length = limit;
    res.set('X-Next-After', String(rows[rows.length - 1].id));
  }
  res.json(rows.map(outCard));
});

app.get('/healthz', (req, res) => res.send('ok'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));
app.use(express.static(path.join(__dirname, 'public')));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'That request is too large.' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid request.' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
});

function start() {
  const server = app.listen(PORT, HOST, () => console.log(`ClassCards running on ${BASE_URL} (${HOST}:${PORT})`));
  function shutdown() {
    server.close(() => { db.close(); process.exit(0); });
    setTimeout(() => process.exit(0), 8000).unref();
  }
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  return server;
}

if (require.main === module) start();

module.exports = { app, db, trustProxySetting };
