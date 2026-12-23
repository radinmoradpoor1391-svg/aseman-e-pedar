import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

mkdirSync(config.dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, 'aseman.db'));

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA synchronous = NORMAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA busy_timeout = 5000');

/* ------------------------- migration runner ----------------------- */

db.exec(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version    TEXT PRIMARY KEY,
    applied_at INTEGER NOT NULL
  )
`);

const applied = new Set(
  db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version)
);
const migDir = path.join(__dirname, 'migrations');
const files = readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();

for (const file of files) {
  const version = file.replace(/\.sql$/, '');
  if (applied.has(version)) continue;
  const sql = readFileSync(path.join(migDir, file), 'utf8');
  db.exec('BEGIN');
  try {
    db.exec(sql);
    db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)')
      .run(version, Date.now());
    db.exec('COMMIT');
    console.log(`[db] applied migration ${version}`);
  } catch (err) {
    db.exec('ROLLBACK');
    throw new Error(`Migration ${file} failed: ${err.message}`);
  }
}

/* --------------------------- query helpers ------------------------ */

export function q(sql, ...params) {
  return db.prepare(sql).all(...params);
}

export function one(sql, ...params) {
  return db.prepare(sql).get(...params);
}

export function run(sql, ...params) {
  return db.prepare(sql).run(...params);
}
