// Where Hana keeps what she knows: memory facts, chat history, WhatsApp watch rules and notes, briefing state.
// On the server it is one SQLite database (data/hana.db, table docs: one JSON document per name); the PC
// keeps plain JSON files in data/, its copy for when the server can't be reached. Callers pass the JSON
// file's path either way; in the database the file's name is the key. On the first run with the database,
// a document it doesn't have yet is imported from the old file.
const fs = require('fs');
const path = require('path');

let db = null, dbFile = null;

function useSqlite(file) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;'
    + 'CREATE TABLE IF NOT EXISTS docs (name TEXT PRIMARY KEY, json TEXT NOT NULL, updated INTEGER NOT NULL);');
  dbFile = file;
}

function readFile(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

// The document for this file, or null.
function read(file) {
  if (!db) return readFile(file);
  const row = db.prepare('SELECT json FROM docs WHERE name = ?').get(path.basename(file));
  if (row) { try { return JSON.parse(row.json); } catch { return null; } }
  const old = readFile(file); // first run: bring the old file in
  if (old !== null) write(file, old);
  return old;
}

function write(file, value) {
  if (db) {
    db.prepare('INSERT INTO docs (name, json, updated) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET json = excluded.json, updated = excluded.updated')
      .run(path.basename(file), JSON.stringify(value), Date.now());
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 1));
}

// A consistent copy of the whole database in one file (server/watchdog.js makes the nightly backup).
function backup(file) {
  if (!db) throw new Error('no database (JSON files mode)');
  db.exec(`VACUUM INTO '${String(file).replace(/'/g, "''")}'`);
}

module.exports = { useSqlite, read, write, backup, usingDb: () => dbFile };
