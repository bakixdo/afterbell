import Database from "better-sqlite3";
import { readFileSync, readdirSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

export type DB = Database.Database;

let _db: DB | null = null;

export function dbPath(): string {
  return resolve(/*turbopackIgnore: true*/ process.env.AFTERBELL_DB_PATH || "var/afterbell.db");
}

export function migrate(db: DB) {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const dir = resolve(/*turbopackIgnore: true*/ process.env.AFTERBELL_MIGRATIONS_DIR || join(/*turbopackIgnore: true*/ process.cwd(), "db/migrations"));
  const files = readdirSync(/*turbopackIgnore: true*/ dir).filter((f) => f.endsWith(".sql")).sort();
  const applied = new Set((db.prepare("SELECT version FROM schema_migrations").all() as { version: string }[]).map((r) => r.version));
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = readFileSync(/*turbopackIgnore: true*/ join(/*turbopackIgnore: true*/ dir, f), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations(version, applied_at) VALUES (?, ?)").run(f, new Date().toISOString());
    })();
  }
}

export function openDb(path = dbPath()): DB {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.pragma("foreign_keys = ON");
  migrate(db);
  return db;
}

export function db(): DB {
  if (!_db) _db = openDb();
  return _db;
}

/** For tests: swap the singleton. */
export function setDb(d: DB | null) {
  _db = d;
}

export function newId(prefix: string, bytes = 9): string {
  return `${prefix}_${randomBytes(bytes).toString("base64url")}`;
}

export const nowIso = () => new Date().toISOString();
export const nowSec = () => Math.floor(Date.now() / 1000);
