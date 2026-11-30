// Upgrading a database made by an older version: the built-in APUSH class gets its fixed slug,
// users get a session version, and nothing is duplicated or lost.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'classcards-mig-'));
const DB_PATH = path.join(dir, 'old.db');
process.env.DB_PATH = DB_PATH;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

function loadDb() {
  delete require.cache[require.resolve('../db.js')];
  return require('../db.js');
}

test('old database: APUSH found by its row, slug added, no duplicates', () => {
  const old = new Database(DB_PATH);
  old.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, google_id TEXT UNIQUE NOT NULL, email TEXT NOT NULL,
      name TEXT, picture TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), last_login TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE layouts (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      slug TEXT UNIQUE, name TEXT NOT NULL, fields TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE classes (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#2962ff', layout_id INTEGER NOT NULL REFERENCES layouts(id) ON DELETE RESTRICT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE cards (id INTEGER PRIMARY KEY AUTOINCREMENT, class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
      owner_id INTEGER REFERENCES users(id) ON DELETE CASCADE, fields TEXT NOT NULL, is_html INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO users (google_id, email) VALUES ('g', 'u@example.com');
    INSERT INTO layouts (owner_id, slug, name, fields) VALUES (NULL, 'apush', 'APUSH', '[]');
    INSERT INTO classes (owner_id, name, layout_id) VALUES (1, 'APUSH', 1);       -- a user's own class with the same name
    INSERT INTO classes (owner_id, name, layout_id) VALUES (NULL, 'APUSH', 1);    -- the built-in one
    INSERT INTO cards (class_id, owner_id, fields) VALUES (2, 1, '{"term":"mine"}');
  `);
  old.close();

  let db = loadDb();
  const builtins = db.prepare('SELECT * FROM classes WHERE owner_id IS NULL').all();
  assert.equal(builtins.length, 1);
  assert.equal(builtins[0].id, 2);
  assert.equal(builtins[0].slug, 'apush');
  assert.equal(db.prepare('SELECT slug FROM classes WHERE id = 1').get().slug, null, "user's class untouched");
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cards WHERE class_id = 2 AND owner_id IS NULL').get().n, 154);
  assert.equal(db.prepare('SELECT fields FROM cards WHERE owner_id = 1').get().fields, '{"term":"mine"}');
  assert.equal(db.prepare('SELECT session_version FROM users WHERE id = 1').get().session_version, 0);

  // Renaming the built-in class no longer makes the next start create a second APUSH class.
  db.prepare(`UPDATE classes SET name = 'US History' WHERE id = 2`).run();
  db.close();
  db = loadDb();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM classes WHERE owner_id IS NULL').get().n, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM cards WHERE owner_id IS NULL').get().n, 154);
  db.close();
});
