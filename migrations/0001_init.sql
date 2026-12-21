-- D1 schema v3（单用户模型；与 src/db.ts 中的 SCHEMA_STATEMENTS 保持一致）
-- 说明：Worker 首次访问会自动执行幂等建表，无需手动运行此文件。
-- 如需用 CLI 管理：npx wrangler d1 migrations apply subs-db --local / --remote

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  salt TEXT NOT NULL,
  hash TEXT NOT NULL,
  iterations INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS sources (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  url TEXT,
  node_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_fetched_at INTEGER,
  auto_refresh INTEGER NOT NULL DEFAULT 1,
  fail_count INTEGER NOT NULL DEFAULT 0,
  userinfo TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sources_user_created ON sources(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS nodes (
  source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  uri TEXT NOT NULL,
  node_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  server TEXT NOT NULL,
  port INTEGER NOT NULL,
  node_json TEXT NOT NULL,
  PRIMARY KEY (source_id, uri)
);
CREATE INDEX IF NOT EXISTS idx_nodes_source_pos ON nodes(source_id, position);
CREATE INDEX IF NOT EXISTS idx_nodes_type ON nodes(type);
CREATE INDEX IF NOT EXISTS idx_nodes_name ON nodes(name);

CREATE TABLE IF NOT EXISTS combos (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  dedupe INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  node_count INTEGER NOT NULL DEFAULT 0,
  missing_count INTEGER NOT NULL DEFAULT 0,
  prefixes_json TEXT,
  rename_rules_json TEXT,
  filter_info_nodes INTEGER NOT NULL DEFAULT 0,
  custom_rules TEXT,
  sort_mode TEXT NOT NULL DEFAULT 'manual',
  access_count INTEGER NOT NULL DEFAULT 0,
  last_accessed_at INTEGER,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_combos_user_created ON combos(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS combo_items (
  combo_id TEXT NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
  group_pos INTEGER NOT NULL,
  source_id TEXT NOT NULL,
  uri TEXT NOT NULL,
  uri_pos INTEGER NOT NULL,
  PRIMARY KEY (combo_id, group_pos, uri_pos)
);

CREATE TABLE IF NOT EXISTS combo_rules (
  combo_id TEXT NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  source_id TEXT NOT NULL,
  include TEXT,
  exclude TEXT,
  types TEXT,
  PRIMARY KEY (combo_id, position)
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at);

CREATE TABLE IF NOT EXISTS access_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  combo_id TEXT NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
  target TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT,
  status INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_access_logs_combo_created ON access_logs(combo_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_access_logs_created ON access_logs(created_at);

INSERT INTO meta (key, value) VALUES ('schema_version', '3')
ON CONFLICT(key) DO UPDATE SET value = excluded.value;
