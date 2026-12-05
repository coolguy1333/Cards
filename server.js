const path = require('path');
const crypto = require('crypto');
try { process.loadEnvFile(path.join(__dirname, '.env')); } catch { /* no .env file — use real env vars */ }

const { once } = require('events');
const express = require('express');
const cookieSession = require('cookie-session');
const Cookies = require('cookies');
const { OAuth2Client } = require('google-auth-library');
const db = require('./db');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const BASE_URL = (process.env.BASE_URL || process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/$/, '');
const REDIRECT_URI = `${BASE_URL}/auth/google/callback`;
const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET } = process.env;
const DEV_LOGIN = process.env.DEV_LOGIN === '1' && process.env.NODE_ENV !== 'production';
const list = v => String(v || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const ALLOWED_EMAILS = list(process.env.ALLOWED_EMAILS);
// Email domains allowed to sign in (e.g. "school.org"). Empty = no domain restriction.
const ALLOWED_DOMAINS = list(process.env.ALLOWED_DOMAINS).map(d => d.replace(/^@/, ''));
const numEnv = (name, def) => {
  const v = process.env[name];
  if (v == null || v.trim() === '') return def;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : def;
};
// Total size of everything one user stores (cards, layouts, classes). 0 = no limit.
const MAX_USER_BYTES = Math.round(numEnv('MAX_USER_STORAGE_MB', 10) * 1024 * 1024);
// Create/edit/delete requests per user (or address, when signed out) per minute. 0 = no limit.
const WRITE_LIMIT_PER_MINUTE = Math.floor(numEnv('WRITE_LIMIT_PER_MINUTE', 120));
const CARDS_PAGE_DEFAULT = 500;
const CARDS_PAGE_MAX = 1000;
const SECURE_COOKIES = BASE_URL.startsWith('https://');
// __Host- cookies must be Secure, so the prefixed name is only used when the site is https.
const LEGACY_SESSION_COOKIE = 'classcards_session';
const SESSION_COOKIE = SECURE_COOKIES ? `__Host-${LEGACY_SESSION_COOKIE}` : LEGACY_SESSION_COOKIE;

let SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET && process.env.NODE_ENV === 'production') {
  // A random secret would sign everyone out on every restart, so production must set one.
  throw new Error('SESSION_SECRET is not set. Set it to a long random string (openssl rand -hex 32) '
    + 'before starting ClassCards with NODE_ENV=production.');
}
if (!SESSION_SECRET) {
  SESSION_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('SESSION_SECRET not set — using a random one (everyone is signed out on restart).');
}
if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET) {
  console.warn('GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET not set — Google sign-in is disabled.');
}

const oauth = GOOGLE_CLIENT_ID
  ? new OAuth2Client({ clientId: GOOGLE_CLIENT_ID, clientSecret: GOOGLE_CLIENT_SECRET, redirectUri: REDIRECT_URI })
  : null;

const app = express();
// Which proxies may set X-Forwarded-For/-Proto. The default trusts only proxies on this machine or a
// private network (local nginx, Docker bridge, a LAN Cloudflare Tunnel), so a client connecting
// directly can't fake its address to get around the rate limit. Accepts any Express value:
// true/false, a hop count, or a comma-separated list of names/IPs/CIDRs.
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
  if (SECURE_COOKIES) res.set('Strict-Transport-Security', 'max-age=15552000');
  if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) res.set('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '64kb' }));
app.use(cookieSession({
  name: SESSION_COOKIE,
  secret: SESSION_SECRET,
  httpOnly: true,
  sameSite: 'lax',
  secure: SECURE_COOKIES,
  path: '/',
  maxAge: 30 * 24 * 60 * 60 * 1000,
}));

// Moving to the __Host- name: a valid session in the old cookie is copied into the new one
// (so nobody is signed out) and the old cookie is cleared.
const LEGACY_COOKIE_RE = new RegExp(`(?:^|;\\s*)${LEGACY_SESSION_COOKIE}=`); // name has no regex characters
app.use((req, res, next) => {
  if (SESSION_COOKIE === LEGACY_SESSION_COOKIE || !LEGACY_COOKIE_RE.test(req.headers.cookie || '')) return next();
  const jar = new Cookies(req, res, { keys: [SESSION_SECRET] });
  const raw = jar.get(LEGACY_SESSION_COOKIE, { signed: true });
  if (raw && !req.session.userId) {
    try {
      const data = JSON.parse(Buffer.from(raw, 'base64').toString('utf8'));
      if (data && typeof data === 'object') Object.assign(req.session, data);
    } catch { /* unreadable old cookie: just drop it */ }
  }
  jar.set(LEGACY_SESSION_COOKIE, null, { signed: true, path: '/', httpOnly: true, sameSite: 'lax' });
  next();
});

// ---------- helpers ----------
function isAllowed(email) {
  if (!ALLOWED_EMAILS.length && !ALLOWED_DOMAINS.length) return true;
  const e = String(email || '').toLowerCase();
  return ALLOWED_EMAILS.includes(e) || ALLOWED_DOMAINS.includes(e.slice(e.lastIndexOf('@') + 1));
}
const getUser = req => {
  const row = req.session?.userId
    ? db.prepare('SELECT id, email, name, picture, session_version FROM users WHERE id = ?').get(req.session.userId)
    : null;
  if (!row || !isAllowed(row.email)) return null; // removing an email from ALLOWED_EMAILS also ends its sessions
  // Sessions from before session versions existed carry none and count as version 0.
  if ((req.session.sv ?? 0) !== row.session_version) return null; // signed out everywhere since
  const { session_version, ...user } = row; // eslint-disable-line no-unused-vars
  return user;
};
function signIn(req, userId) {
  req.session.userId = userId;
  req.session.sv = db.prepare('SELECT session_version FROM users WHERE id = ?').get(userId).session_version;
}

function requireUser(req, res, next) {
  const user = getUser(req);
  if (!user) return res.status(401).json({ error: 'Sign in to do that.' });
  req.user = user;
  next();
}

function upsertUser({ sub, email, name, picture }) {
  db.prepare(`
    INSERT INTO users (google_id, email, name, picture) VALUES (?, ?, ?, ?)
    ON CONFLICT(google_id) DO UPDATE SET
      email = excluded.email, name = excluded.name, picture = excluded.picture,
      last_login = datetime('now')
  `).run(sub, email, name || email, picture || null);
  return db.prepare('SELECT id FROM users WHERE google_id = ?').get(sub).id;
}

// Bytes one user stores. Built-in cards and classes don't count.
const usageOf = uid => db.prepare(`SELECT
    (SELECT COALESCE(SUM(LENGTH(CAST(fields AS BLOB))), 0) FROM cards WHERE owner_id = ?) +
    (SELECT COALESCE(SUM(LENGTH(CAST(fields AS BLOB)) + LENGTH(CAST(name AS BLOB))), 0) FROM layouts WHERE owner_id = ?) +
    (SELECT COALESCE(SUM(LENGTH(CAST(name AS BLOB)) + LENGTH(color)), 0) FROM classes WHERE owner_id = ?) AS n`).get(uid, uid, uid).n;
const bytes = s => Buffer.byteLength(s, 'utf8');
// Shrinking or same-size edits are always allowed, so a user over the limit can still tidy up.
function overQuota(uid, newBytes, oldBytes = 0) {
  if (!MAX_USER_BYTES || newBytes <= oldBytes) return null;
  if (usageOf(uid) - oldBytes + newBytes <= MAX_USER_BYTES) return null;
  return `Storage limit reached (${+(MAX_USER_BYTES / 1048576).toFixed(2)} MB). Delete some cards or layouts first.`;
}

// Simple fixed-window limiter for writes, kept in memory.
const writeHits = new Map();
function writeLimit(req, res, next) {
  if (!WRITE_LIMIT_PER_MINUTE || req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  const key = req.session?.userId ? `u${req.session.userId}` : `ip${req.ip}`;
  const now = Date.now();
  let hit = writeHits.get(key);
  if (!hit || hit.reset <= now) {
    if (writeHits.size > 10000) for (const [k, v] of writeHits) if (v.reset <= now) writeHits.delete(k);
    hit = { n: 0, reset: now + 60_000 };
    writeHits.set(key, hit);
  }
  if (++hit.n > WRITE_LIMIT_PER_MINUTE) {
    res.set('Retry-After', String(Math.ceil((hit.reset - now) / 1000)));
    return res.status(429).json({ error: 'Too many changes at once. Wait a moment and try again.' });
  }
  next();
}

const COLOR_RE = /^#[0-9a-f]{6}$/i;
const TYPES = ['text', 'long', 'number', 'date'];
const PLACES = ['front', 'sub', 'meta', 'back'];
const str = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').trim().slice(0, max);

const layoutFor = (id, userId) => db.prepare(
  'SELECT * FROM layouts WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)').get(id, userId ?? -1);
const classFor = (id, userId) => db.prepare(
  'SELECT * FROM classes WHERE id = ? AND (owner_id IS NULL OR owner_id = ?)').get(id, userId ?? -1);
const classLayoutFields = classId => JSON.parse(db.prepare(
  'SELECT l.fields FROM classes c JOIN layouts l ON l.id = c.layout_id WHERE c.id = ?').get(classId).fields);

const layoutOut = l => ({ id: l.id, name: l.name, fields: JSON.parse(l.fields), builtin: l.owner_id == null });
const classOut = (c, userId) => ({
  id: c.id, name: c.name, color: c.color, layoutId: c.layout_id, builtin: c.owner_id == null,
  cardCount: db.prepare('SELECT COUNT(*) AS n FROM cards WHERE class_id = ? AND (owner_id IS NULL OR owner_id = ?)')
    .get(c.id, userId ?? -1).n,
});
const cardOut = (c, userId) => ({
  id: c.id, classId: c.class_id, fields: JSON.parse(c.fields), isHtml: !!c.is_html,
  mine: c.owner_id != null && c.owner_id === userId, builtin: c.owner_id == null,
});

// A layout is a list of fields. Existing field keys are kept on edit so saved cards keep their data.
function cleanLayout(b, oldFields = []) {
  const name = str(b.name, 60);
  if (!name) return { error: 'Layout name is required.' };
  if (!Array.isArray(b.fields) || b.fields.length < 1 || b.fields.length > 12) return { error: 'A layout needs 1–12 fields.' };
  const oldKeys = new Set(oldFields.map(f => f.key));
  const used = new Set();
  const fields = [];
  for (const f of b.fields) {
    const label = str(f?.label, 40);
    if (!label) return { error: 'Every field needs a name.' };
    const type = TYPES.includes(f.type) ? f.type : 'text';
    const place = PLACES.includes(f.place) ? f.place : 'back';
    let key = typeof f.key === 'string' && oldKeys.has(f.key) && !used.has(f.key) ? f.key : null;
    while (!key || used.has(key)) key = 'f' + crypto.randomBytes(4).toString('hex');
    used.add(key);
    const out = { key, label, type, place };
    if (f.group && (type === 'number' || type === 'text')) out.group = true;
    const old = oldFields.find(o => o.key === key);
    if (old?.names) out.names = old.names;
    fields.push(out);
  }
  if (!fields.some(f => f.place === 'front')) return { error: 'At least one field has to go on the front.' };
  if (fields.filter(f => f.group).length > 3) return { error: 'Up to 3 fields can be used for sections.' };
  return { layout: { name, fields } };
}

function cleanCardFields(input, layoutFields) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const f of layoutFields) {
    const v = src[f.key];
    if (f.type === 'number') {
      if (v === '' || v == null) { out[f.key] = null; continue; }
      const n = Number(v);
      if (!Number.isInteger(n) || n < 0 || n > 99999) return { error: `${f.label} must be a whole number.` };
      out[f.key] = n;
    } else {
      out[f.key] = str(v, f.type === 'long' ? 4000 : 200);
    }
  }
  const first = layoutFields.find(f => f.place === 'front');
  if (out[first.key] == null || out[first.key] === '') return { error: `${first.label} is required.` };
  return { fields: out };
}

// ---------- auth ----------
const OAUTH_TTL_MS = 10 * 60 * 1000;
const sameToken = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length
  && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// Authorization code flow with state, PKCE (S256) and an ID-token nonce.
app.get('/auth/google', async (req, res, next) => {
  if (!oauth) return res.status(503).send('Google sign-in is not configured on this server.');
  try {
    const state = crypto.randomBytes(16).toString('hex');
    const nonce = crypto.randomBytes(16).toString('hex');
    const { codeVerifier, codeChallenge } = await oauth.generateCodeVerifierAsync();
    req.session.oauthState = null; // from older versions
    req.session.oauth = { state, nonce, verifier: codeVerifier, at: Date.now() };
    res.redirect(oauth.generateAuthUrl({
      scope: ['openid', 'email', 'profile'], state, nonce, prompt: 'select_account',
      code_challenge: codeChallenge, code_challenge_method: 'S256',
    }));
  } catch (e) { next(e); }
});

app.get('/auth/google/callback', async (req, res) => {
  const { code, state, error } = req.query;
  const pending = req.session.oauth;
  req.session.oauth = null;
  req.session.oauthState = null;
  if (error) return res.redirect('/?login=cancelled');
  if (!oauth || typeof code !== 'string' || !pending || !sameToken(state, pending.state)
      || !(Date.now() - pending.at < OAUTH_TTL_MS)) {
    return res.status(400).send('Invalid sign-in request. <a href="/">Go back</a>');
  }
  try {
    const { tokens } = await oauth.getToken({ code, codeVerifier: pending.verifier });
    const ticket = await oauth.verifyIdToken({ idToken: tokens.id_token, audience: GOOGLE_CLIENT_ID });
    const p = ticket.getPayload();
    if (!sameToken(p.nonce, pending.nonce)) return res.status(400).send('Invalid sign-in request. <a href="/">Go back</a>');
    if (!p.email_verified) return res.status(403).send('Your Google email is not verified.');
    if (!isAllowed(p.email)) {
      return res.status(403).send('This account is not allowed on this server. <a href="/">Go back</a>');
    }
    signIn(req, upsertUser(p));
    res.redirect('/');
  } catch (e) {
    console.error('OAuth callback failed:', e.message);
    res.status(500).send('Sign-in failed. <a href="/">Try again</a>');
  }
});

if (DEV_LOGIN) {
  console.warn('DEV_LOGIN enabled — /auth/dev signs in a local test user. Never use in production.');
  app.get('/auth/dev', (req, res) => {
    signIn(req, upsertUser({ sub: 'dev-user', email: 'dev@localhost', name: 'Dev User' }));
    res.redirect('/');
  });
}

// Signing out ends every session of that account, on every device.
app.post('/auth/logout', (req, res) => {
  const user = getUser(req);
  if (user) db.prepare('UPDATE users SET session_version = session_version + 1 WHERE id = ?').run(user.id);
  req.session = null;
  res.json({ ok: true });
});

// ---------- API ----------
app.use('/api', writeLimit);
app.get('/api/me', (req, res) => {
  res.json({ user: getUser(req), googleEnabled: !!oauth, devLogin: DEV_LOGIN });
});

// --- layouts ---
app.get('/api/layouts', (req, res) => {
  const user = getUser(req);
  res.json(db.prepare('SELECT * FROM layouts WHERE owner_id IS NULL OR owner_id = ? ORDER BY (owner_id IS NOT NULL), id')
    .all(user?.id ?? -1).map(layoutOut));
});

app.post('/api/layouts', requireUser, (req, res) => {
  const { layout, error } = cleanLayout(req.body || {});
  if (error) return res.status(400).json({ error });
  const n = db.prepare('SELECT COUNT(*) AS n FROM layouts WHERE owner_id = ?').get(req.user.id).n;
  if (n >= 100) return res.status(400).json({ error: 'Layout limit reached (100).' });
  const json = JSON.stringify(layout.fields);
  const quota = overQuota(req.user.id, bytes(json) + bytes(layout.name));
  if (quota) return res.status(413).json({ error: quota });
  const id = db.prepare('INSERT INTO layouts (owner_id, name, fields) VALUES (?, ?, ?)')
    .run(req.user.id, layout.name, json).lastInsertRowid;
  res.status(201).json(layoutOut(db.prepare('SELECT * FROM layouts WHERE id = ?').get(id)));
});

app.put('/api/layouts/:id', requireUser, (req, res) => {
  const old = db.prepare('SELECT * FROM layouts WHERE id = ? AND owner_id = ?').get(Number(req.params.id), req.user.id);
  if (!old) return res.status(404).json({ error: 'Layout not found. Built-in layouts can’t be edited; duplicate one instead.' });
  const { layout, error } = cleanLayout(req.body || {}, JSON.parse(old.fields));
  if (error) return res.status(400).json({ error });
  const json = JSON.stringify(layout.fields);
  const quota = overQuota(req.user.id, bytes(json) + bytes(layout.name), bytes(old.fields) + bytes(old.name));
  if (quota) return res.status(413).json({ error: quota });
  db.prepare('UPDATE layouts SET name = ?, fields = ? WHERE id = ?').run(layout.name, json, old.id);
  res.json(layoutOut(db.prepare('SELECT * FROM layouts WHERE id = ?').get(old.id)));
});

app.delete('/api/layouts/:id', requireUser, (req, res) => {
  const id = Number(req.params.id);
  const own = db.prepare('SELECT 1 FROM layouts WHERE id = ? AND owner_id = ?').get(id, req.user.id);
  if (!own) return res.status(404).json({ error: 'Layout not found.' });
  const inUse = db.prepare('SELECT name FROM classes WHERE layout_id = ?').all(id);
  if (inUse.length) return res.status(400).json({ error: `Used by: ${inUse.map(c => c.name).join(', ')}. Change or delete those classes first.` });
  db.prepare('DELETE FROM layouts WHERE id = ?').run(id);
  res.json({ ok: true });
});

// --- classes ---
app.get('/api/classes', (req, res) => {
  const user = getUser(req);
  res.json(db.prepare('SELECT * FROM classes WHERE owner_id IS NULL OR owner_id = ? ORDER BY (owner_id IS NOT NULL), name COLLATE NOCASE')
    .all(user?.id ?? -1).map(c => classOut(c, user?.id)));
});

function cleanClass(b, userId) {
  const name = str(b.name, 60);
  if (!name) return { error: 'Class name is required.' };
  const color = COLOR_RE.test(b.color || '') ? b.color.toLowerCase() : '#2962ff';
  const layout = layoutFor(Number(b.layoutId), userId);
  if (!layout) return { error: 'Pick a layout.' };
  return { cls: { name, color, layoutId: layout.id } };
}

app.post('/api/classes', requireUser, (req, res) => {
  const { cls, error } = cleanClass(req.body || {}, req.user.id);
  if (error) return res.status(400).json({ error });
  const n = db.prepare('SELECT COUNT(*) AS n FROM classes WHERE owner_id = ?').get(req.user.id).n;
  if (n >= 100) return res.status(400).json({ error: 'Class limit reached (100).' });
  const quota = overQuota(req.user.id, bytes(cls.name) + bytes(cls.color));
  if (quota) return res.status(413).json({ error: quota });
  const id = db.prepare('INSERT INTO classes (owner_id, name, color, layout_id) VALUES (?, ?, ?, ?)')
    .run(req.user.id, cls.name, cls.color, cls.layoutId).lastInsertRowid;
  res.status(201).json(classOut(db.prepare('SELECT * FROM classes WHERE id = ?').get(id), req.user.id));
});

app.put('/api/classes/:id', requireUser, (req, res) => {
  const old = db.prepare('SELECT * FROM classes WHERE id = ? AND owner_id = ?').get(Number(req.params.id), req.user.id);
  if (!old) return res.status(404).json({ error: 'Class not found. Built-in classes can’t be edited.' });
  const { cls, error } = cleanClass(req.body || {}, req.user.id);
  if (error) return res.status(400).json({ error });
  if (cls.layoutId !== old.layout_id && db.prepare('SELECT 1 FROM cards WHERE class_id = ?').get(old.id)) {
    return res.status(400).json({ error: 'You can’t switch the layout of a class that already has cards.' });
  }
  const quota = overQuota(req.user.id, bytes(cls.name) + bytes(cls.color), bytes(old.name) + bytes(old.color));
  if (quota) return res.status(413).json({ error: quota });
  db.prepare('UPDATE classes SET name = ?, color = ?, layout_id = ? WHERE id = ?').run(cls.name, cls.color, cls.layoutId, old.id);
  res.json(classOut(db.prepare('SELECT * FROM classes WHERE id = ?').get(old.id), req.user.id));
});

app.delete('/api/classes/:id', requireUser, (req, res) => {
  const info = db.prepare('DELETE FROM classes WHERE id = ? AND owner_id = ?').run(Number(req.params.id), req.user.id);
  if (!info.changes) return res.status(404).json({ error: 'Class not found.' });
  res.json({ ok: true });
});

// --- cards ---
// Paged by card id: ?after=<last id seen>&limit=<1..1000>. The response is still a plain array;
// when there are more cards, the X-Next-After header holds the value to pass as ?after=.
const intParam = (v, def, min, max) => {
  const n = Number(v);
  return v == null || v === '' || !Number.isInteger(n) ? def : Math.min(max, Math.max(min, n));
};
app.get('/api/classes/:id/cards', (req, res) => {
  const user = getUser(req);
  const cls = classFor(Number(req.params.id), user?.id);
  if (!cls) return res.status(404).json({ error: 'Class not found.' });
  const limit = intParam(req.query.limit, CARDS_PAGE_DEFAULT, 1, CARDS_PAGE_MAX);
  const after = intParam(req.query.after, 0, 0, Number.MAX_SAFE_INTEGER);
  const rows = db.prepare('SELECT * FROM cards WHERE class_id = ? AND (owner_id IS NULL OR owner_id = ?) AND id > ? ORDER BY id LIMIT ?')
    .all(cls.id, user?.id ?? -1, after, limit + 1);
  if (rows.length > limit) {
    rows.length = limit;
    res.set('X-Next-After', String(rows[rows.length - 1].id));
  }
  res.json(rows.map(c => cardOut(c, user?.id)));
});

app.post('/api/classes/:id/cards', requireUser, (req, res) => {
  const cls = classFor(Number(req.params.id), req.user.id);
  if (!cls) return res.status(404).json({ error: 'Class not found.' });
  const { fields, error } = cleanCardFields(req.body?.fields, classLayoutFields(cls.id));
  if (error) return res.status(400).json({ error });
  const n = db.prepare('SELECT COUNT(*) AS n FROM cards WHERE owner_id = ?').get(req.user.id).n;
  if (n >= 20000) return res.status(400).json({ error: 'Card limit reached.' });
  const json = JSON.stringify(fields);
  const quota = overQuota(req.user.id, bytes(json));
  if (quota) return res.status(413).json({ error: quota });
  const id = db.prepare('INSERT INTO cards (class_id, owner_id, fields, is_html) VALUES (?, ?, ?, 0)')
    .run(cls.id, req.user.id, json).lastInsertRowid;
  res.status(201).json(cardOut(db.prepare('SELECT * FROM cards WHERE id = ?').get(id), req.user.id));
});

app.put('/api/cards/:id', requireUser, (req, res) => {
  const card = db.prepare('SELECT * FROM cards WHERE id = ? AND owner_id = ?').get(Number(req.params.id), req.user.id);
  if (!card) return res.status(404).json({ error: 'Card not found.' });
  const { fields, error } = cleanCardFields(req.body?.fields, classLayoutFields(card.class_id));
  if (error) return res.status(400).json({ error });
  const json = JSON.stringify(fields);
  const quota = overQuota(req.user.id, bytes(json), bytes(card.fields));
  if (quota) return res.status(413).json({ error: quota });
  db.prepare(`UPDATE cards SET fields = ?, updated_at = datetime('now') WHERE id = ?`).run(json, card.id);
  res.json(cardOut(db.prepare('SELECT * FROM cards WHERE id = ?').get(card.id), req.user.id));
});

app.delete('/api/cards/:id', requireUser, (req, res) => {
  const info = db.prepare('DELETE FROM cards WHERE id = ? AND owner_id = ?').run(Number(req.params.id), req.user.id);
  if (!info.changes) return res.status(404).json({ error: 'Card not found.' });
  res.json({ ok: true });
});

// Export everything you made (backup / move to another server). Streamed in batches so a large
// account never has to sit in memory as one JSON string.
const EXPORT_BATCH = 500;
app.get('/api/export', requireUser, async (req, res, next) => {
  const uid = req.user.id;
  let aborted = false;
  res.on('close', () => { aborted = !res.writableFinished; });
  const write = async chunk => {
    if (aborted) throw Object.assign(new Error('client went away'), { aborted: true });
    if (!res.write(chunk)) await Promise.race([once(res, 'drain'), once(res, 'close')]);
  };
  try {
    const layouts = db.prepare('SELECT * FROM layouts WHERE owner_id = ?').all(uid).map(layoutOut);
    const classes = db.prepare(`
      SELECT c.*, l.name AS layout_name FROM classes c JOIN layouts l ON l.id = c.layout_id
      WHERE c.owner_id = ? OR c.id IN (SELECT class_id FROM cards WHERE owner_id = ?) ORDER BY c.id`).all(uid, uid);
    const page = db.prepare('SELECT id, fields FROM cards WHERE class_id = ? AND owner_id = ? AND id > ? ORDER BY id LIMIT ?');
    res.status(200);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="classcards-export.json"');
    await write(`{"exportedAt":${JSON.stringify(new Date().toISOString())},"layouts":${JSON.stringify(layouts)},"classes":[`);
    for (let i = 0; i < classes.length; i++) {
      const c = classes[i];
      const head = JSON.stringify({ name: c.name, color: c.color, layout: c.layout_name, builtin: c.owner_id == null });
      await write(`${i ? ',' : ''}${head.slice(0, -1)},"cards":[`);
      let after = 0, first = true;
      for (;;) {
        const rows = page.all(c.id, uid, after, EXPORT_BATCH);
        if (!rows.length) break;
        await write((first ? '' : ',') + rows.map(r => r.fields).join(','));
        first = false;
        after = rows[rows.length - 1].id;
      }
      await write(']}');
    }
    res.end(']}');
  } catch (e) {
    if (e.aborted) return;
    if (!res.headersSent) return next(e);
    console.error('Export failed:', e.message);
    res.destroy(e);
  }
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

module.exports = { app, db, trustProxySetting, oauth, isAllowed, usageOf, SESSION_COOKIE, LEGACY_SESSION_COOKIE, MAX_USER_BYTES };
