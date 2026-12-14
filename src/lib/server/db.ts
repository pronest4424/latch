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
-- ====================================================================
--                         WATCHTOWER TABLES
-- ====================================================================
-- watchtower_subscriptions: per-user per-contract watch, with channels.
-- watchtower_events: every observed event (dedup key = txHash:logIndex).
-- watchtower_deliveries: outbox for webhook + telegram, with retry state.
-- watchtower_cursor: per-network last-indexed block, so restart resumes.
CREATE TABLE IF NOT EXISTS watchtower_subscriptions (
  id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  network TEXT NOT NULL,
  address TEXT NOT NULL,
  -- channels: JSON array e.g. [{"kind":"webhook","url":"https://…","secret":"…"},{"kind":"telegram","chatId":"…"}]
  channels TEXT NOT NULL DEFAULT '[]',
  -- event_mask: JSON array of event names to subscribe to; empty = all supported
  event_mask TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS watchtower_sub_wallet ON watchtower_subscriptions(wallet, updated_at);
CREATE INDEX IF NOT EXISTS watchtower_sub_addr ON watchtower_subscriptions(network, address) WHERE active = 1;

CREATE TABLE IF NOT EXISTS watchtower_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  network TEXT NOT NULL,
  address TEXT NOT NULL,
  event_name TEXT NOT NULL,
  block_number INTEGER NOT NULL,
  block_hash TEXT NOT NULL,
  tx_hash TEXT NOT NULL,
  log_index INTEGER NOT NULL,
  topic0 TEXT NOT NULL,
  args_json TEXT NOT NULL,
  observed_at TEXT NOT NULL,
  dedup_key TEXT NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS watchtower_ev_addr ON watchtower_events(network, address, block_number DESC);

CREATE TABLE IF NOT EXISTS watchtower_deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  subscription_id TEXT NOT NULL,
  event_id INTEGER NOT NULL,
  channel_kind TEXT NOT NULL,
  channel_ref TEXT NOT NULL,
  status TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT,
  last_error TEXT,
  delivered_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(subscription_id, event_id, channel_kind, channel_ref)
);
CREATE INDEX IF NOT EXISTS watchtower_del_queue ON watchtower_deliveries(status, next_attempt_at) WHERE status IN ('pending','retry');

CREATE TABLE IF NOT EXISTS watchtower_cursor (
  network TEXT PRIMARY KEY,
  last_block INTEGER NOT NULL,
  updated_at TEXT NOT NULL
);

-- watchtower_inboxes: a test webhook URL on this site, owned by a signed-in wallet.
-- watchtower_inbox_items: deliveries it accepted (only ones signed with a secret of that wallet's subscriptions).
CREATE TABLE IF NOT EXISTS watchtower_inboxes (
  id TEXT PRIMARY KEY,
  wallet TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS watchtower_inbox_wallet ON watchtower_inboxes(wallet);
CREATE TABLE IF NOT EXISTS watchtower_inbox_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  inbox_id TEXT NOT NULL,
  received_at TEXT NOT NULL,
  delivery_id TEXT NOT NULL,
  sent_at TEXT NOT NULL,
  subscription_id TEXT NOT NULL,
  body TEXT NOT NULL,
  UNIQUE(inbox_id, delivery_id)
);
CREATE INDEX IF NOT EXISTS watchtower_inbox_items_by ON watchtower_inbox_items(inbox_id, id DESC);

-- exposure_cache: second-opinion answers from optional providers (Octio pilot), kept 24 h so a key is never paid twice.
-- exposure_usage: paid calls per provider per UTC day, for the local daily budget.
CREATE TABLE IF NOT EXISTS exposure_cache (
  cache_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  opinion TEXT NOT NULL,
  stored_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS exposure_usage (
  provider TEXT NOT NULL,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  charged TEXT NOT NULL DEFAULT '0',
  PRIMARY KEY (provider, day)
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
