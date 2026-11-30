-- AFTERBELL schema v1 (SQLite, WAL). All token amounts are decimal strings of base units.

CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('live','watch-check','watch-investigation')),
  mode TEXT NOT NULL CHECK (mode IN ('hermes','deterministic')),
  status TEXT NOT NULL CHECK (status IN ('queued','running','succeeded','failed','cancelled')),
  is_public INTEGER NOT NULL DEFAULT 0,
  owner_address TEXT,
  input_json TEXT NOT NULL,
  analysis_chain_id INTEGER NOT NULL,
  pinned_block INTEGER,
  pinned_timestamp INTEGER,
  report_json TEXT,
  brief_json TEXT,
  error TEXT,
  hermes_json TEXT,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS runs_created ON runs(created_at);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  specialist TEXT NOT NULL,
  executor TEXT NOT NULL CHECK (executor IN ('hermes','deterministic')),
  status TEXT NOT NULL CHECK (status IN ('pending','running','succeeded','failed','cancelled','skipped')),
  depends_on TEXT NOT NULL DEFAULT '[]',
  attempt INTEGER NOT NULL DEFAULT 0,
  token_hash TEXT,
  input_json TEXT,
  output_json TEXT,
  error TEXT,
  process_json TEXT,
  started_at TEXT,
  finished_at TEXT,
  UNIQUE(run_id, specialist)
);
CREATE INDEX IF NOT EXISTS tasks_run ON tasks(run_id);

CREATE TABLE IF NOT EXISTS tool_calls (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  tool TEXT NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('mcp','in-process')),
  args_json TEXT NOT NULL,
  result_summary TEXT,
  evidence_ids TEXT NOT NULL DEFAULT '[]',
  ok INTEGER NOT NULL,
  error TEXT,
  caller_pid INTEGER,
  started_at TEXT NOT NULL,
  finished_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS tool_calls_run ON tool_calls(run_id);

CREATE TABLE IF NOT EXISTS evidence (
  id TEXT NOT NULL,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  task_id TEXT,
  json TEXT NOT NULL,
  PRIMARY KEY (id, run_id)
);

CREATE TABLE IF NOT EXISTS run_events (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  at TEXT NOT NULL,
  type TEXT NOT NULL,
  task_id TEXT,
  json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS run_events_run ON run_events(run_id, seq);

-- Auth (Sign-In with Ethereum)
CREATE TABLE IF NOT EXISTS auth_nonces (
  nonce TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  address TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

-- Watch orders + payments
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,               -- bytes32 hex sent on-chain
  owner_address TEXT NOT NULL,
  package_id INTEGER NOT NULL,
  amount TEXT NOT NULL,              -- token base units
  token_address TEXT NOT NULL,
  redeemer_address TEXT NOT NULL,
  recipient_address TEXT NOT NULL,   -- treasury
  chain_id INTEGER NOT NULL,
  deadline INTEGER NOT NULL,         -- unix seconds (also enforced on-chain)
  status TEXT NOT NULL CHECK (status IN ('pending','paid','expired','cancelled')),
  watch_config_json TEXT NOT NULL,   -- private: market, size, threshold (never on-chain)
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_owner ON orders(owner_address);

CREATE TABLE IF NOT EXISTS payments (
  tx_hash TEXT NOT NULL,
  chain_id INTEGER NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id),
  payer TEXT NOT NULL,
  amount TEXT NOT NULL,
  block_number INTEGER NOT NULL,
  block_timestamp INTEGER NOT NULL,
  confirmations INTEGER NOT NULL,
  verified_at TEXT NOT NULL,
  PRIMARY KEY (tx_hash, chain_id),
  UNIQUE(order_id)
);

CREATE TABLE IF NOT EXISTS payment_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT,
  tx_hash TEXT,
  owner_address TEXT,
  outcome TEXT NOT NULL,
  detail TEXT,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS watches (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  owner_address TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('payment-pending','watching','paused','expired')),
  config_json TEXT NOT NULL,
  cadence_sec INTEGER NOT NULL,
  starts_at INTEGER,
  expires_at INTEGER,
  next_check_at INTEGER,
  last_check_at INTEGER,
  last_state_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS watches_due ON watches(status, next_check_at);

CREATE TABLE IF NOT EXISTS watch_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  watch_id TEXT NOT NULL REFERENCES watches(id) ON DELETE CASCADE,
  at INTEGER NOT NULL,
  block INTEGER,
  usdg_out TEXT,
  status TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS watch_checks_watch ON watch_checks(watch_id, at);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  watch_id TEXT NOT NULL REFERENCES watches(id) ON DELETE CASCADE,
  owner_address TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body_json TEXT NOT NULL,
  run_id TEXT,
  created_at TEXT NOT NULL,
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS alerts_owner ON alerts(owner_address, created_at);

-- Durable job queue with leases (worker restarts resume work)
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  run_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  locked_by TEXT,
  locked_until INTEGER,
  status TEXT NOT NULL CHECK (status IN ('queued','running','done','failed')),
  last_error TEXT,
  dedupe_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs(status, run_at);

CREATE TABLE IF NOT EXISTS worker_heartbeats (
  worker_id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  beat_at INTEGER NOT NULL,
  pid INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (version TEXT PRIMARY KEY, applied_at TEXT NOT NULL);
