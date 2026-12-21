import type { Env } from "./types";

export const SCHEMA_VERSION = "3";

/**
 * D1 schema（单用户模型；与 migrations/0001_init.sql + 0002 + 0003 保持一致）。
 * Worker 首次访问会自动执行这些幂等 DDL，控制台粘贴部署无需手动跑迁移。
 */
export const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    salt TEXT NOT NULL,
    hash TEXT NOT NULL,
    iterations INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at)`,
  `CREATE TABLE IF NOT EXISTS sources (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sources_user_created ON sources(user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS nodes (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_nodes_source_pos ON nodes(source_id, position)`,
  `CREATE INDEX IF NOT EXISTS idx_nodes_type ON nodes(type)`,
  `CREATE INDEX IF NOT EXISTS idx_nodes_name ON nodes(name)`,
  `CREATE TABLE IF NOT EXISTS combos (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_combos_user_created ON combos(user_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS combo_items (
    combo_id TEXT NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
    group_pos INTEGER NOT NULL,
    source_id TEXT NOT NULL,
    uri TEXT NOT NULL,
    uri_pos INTEGER NOT NULL,
    PRIMARY KEY (combo_id, group_pos, uri_pos)
  )`,
  `DROP INDEX IF EXISTS idx_combo_items_combo`,
  `CREATE TABLE IF NOT EXISTS combo_rules (
    combo_id TEXT NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    source_id TEXT NOT NULL,
    include TEXT,
    exclude TEXT,
    types TEXT,
    PRIMARY KEY (combo_id, position)
  )`,
  `CREATE TABLE IF NOT EXISTS rate_limits (
    bucket TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    reset_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_rate_limits_reset ON rate_limits(reset_at)`,
  `CREATE TABLE IF NOT EXISTS access_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    combo_id TEXT NOT NULL REFERENCES combos(id) ON DELETE CASCADE,
    target TEXT NOT NULL,
    user_agent TEXT,
    ip TEXT,
    status INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_access_logs_combo_created ON access_logs(combo_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_access_logs_created ON access_logs(created_at)`,
  `DROP TABLE IF EXISTS legacy_subs`,
];

const readyByDb = new WeakMap<object, Promise<void>>();
// 生产环境每个 Worker isolate 只绑定一个 D1；确认过版本后不再每个请求查 meta。
// 测试（同一 isolate 内多个内存数据库）在创建环境时调用 resetSchemaCacheForTests()。
let schemaConfirmed = false;
let schemaVersionValue: string | null = null;

export function resetSchemaCacheForTests(): void {
  schemaConfirmed = false;
  schemaVersionValue = null;
}

const UPGRADE_ALTERS: string[] = [
  "ALTER TABLE sources ADD COLUMN auto_refresh INTEGER NOT NULL DEFAULT 1",
  "ALTER TABLE sources ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE combos ADD COLUMN prefixes_json TEXT",
  "ALTER TABLE combos ADD COLUMN sort_mode TEXT NOT NULL DEFAULT 'manual'",
  "ALTER TABLE combos ADD COLUMN access_count INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE combos ADD COLUMN last_accessed_at INTEGER",
  "ALTER TABLE combos ADD COLUMN expires_at INTEGER",
  "ALTER TABLE sources ADD COLUMN userinfo TEXT",
  "ALTER TABLE combos ADD COLUMN rename_rules_json TEXT",
  "ALTER TABLE combos ADD COLUMN filter_info_nodes INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE combos ADD COLUMN custom_rules TEXT",
];

async function initSchema(db: D1Database): Promise<void> {
  try {
    const row = await db
      .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
      .first<{ value: string }>();
    if (row?.value === SCHEMA_VERSION) {
      schemaVersionValue = SCHEMA_VERSION;
      return;
    }
  } catch {
    // 全新的数据库尚无 meta 表，继续执行建表语句
  }
  if (SCHEMA_STATEMENTS.length > 0) {
    await db.batch(SCHEMA_STATEMENTS.map((sql) => db.prepare(sql)));
  }
  // 幂等兼容从 v1 升级上来的已有数据库（已存在的列会抛 duplicate column，忽略即可）
  for (const alter of UPGRADE_ALTERS) {
    try {
      await db.prepare(alter).run();
    } catch {
      /* column already exists */
    }
  }
  await db
    .prepare(
      "INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    )
    .bind(SCHEMA_VERSION)
    .run();
  schemaVersionValue = SCHEMA_VERSION;
}

/** 幂等确保 schema 存在；同一数据库对象最多检查一次，确认后整个 isolate 不再查询。 */
export function ensureSchema(env: Env): Promise<void> {
  if (schemaConfirmed && schemaVersionValue === SCHEMA_VERSION) return Promise.resolve();
  const db = env.SUBS;
  const cached = readyByDb.get(db);
  if (cached) return cached;
  const task = initSchema(db)
    .then(() => {
      schemaConfirmed = true;
    })
    .catch((err) => {
      readyByDb.delete(db);
      throw err;
    });
  readyByDb.set(db, task);
  return task;
}
