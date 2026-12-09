import "server-only";
// node:sqlite (built into Node 22.5+). Loaded through getBuiltinModule so the bundler leaves it alone.
// DB_PATH points at a Railway volume in production (e.g. /data/latch.db); locally ./data/latch.db.
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { DatabaseSync as DatabaseSyncType } from "node:sqlite";

type SqliteModule = typeof import("node:sqlite");

let db: DatabaseSyncType | null = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS inspections (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  address TEXT NOT NULL,
  score INTEGER NOT NULL,
  ecdsa_paths INTEGER NOT NULL,
  summary TEXT NOT NULL,
  result TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS inspections_addr ON inspections(network, address, created_at);
CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  network TEXT NOT NULL,
  address TEXT NOT NULL,
  status TEXT NOT NULL,
  inspection_id TEXT,
  controller TEXT,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workspaces_owner ON workspaces(owner, updated_at);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  message TEXT NOT NULL,
  ref TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS probes (
  service TEXT NOT NULL,
  at TEXT NOT NULL,
  status TEXT NOT NULL,
  latency_ms INTEGER,
  meta TEXT
);
CREATE INDEX IF NOT EXISTS probes_service ON probes(service, at);
CREATE TABLE IF NOT EXISTS credit_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  wallet TEXT NOT NULL,
  delta INTEGER NOT NULL,
  reason TEXT NOT NULL,
  ref TEXT UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS monitors (
  id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  network TEXT NOT NULL,
  address TEXT NOT NULL,
  last_score INTEGER,
  last_summary TEXT,
  last_checked_at TEXT,
  alert TEXT,
  created_at TEXT NOT NULL
);
`;

export function getDb(): DatabaseSyncType {
  if (db) return db;
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as SqliteModule;
  const path = resolve(process.env.DB_PATH || "data/latch.db");
  mkdirSync(dirname(path), { recursive: true });
  db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 4000;");
  db.exec(SCHEMA);
  return db;
}

export function logActivity(kind: string, message: string, ref?: string) {
  getDb().prepare("INSERT INTO activity (kind, message, ref, created_at) VALUES (?, ?, ?, ?)").run(kind, message, ref ?? null, new Date().toISOString());
}
