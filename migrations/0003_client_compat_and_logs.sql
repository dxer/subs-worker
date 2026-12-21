-- D1 schema v3：单用户模型，清理 legacy_subs，补充上游流量信息、组合过滤/改名/自定义规则及访问日志
-- Worker 首次访问会自动执行幂等升级，控制台粘贴部署无需手动运行此文件。

ALTER TABLE sources ADD COLUMN userinfo TEXT;
ALTER TABLE combos ADD COLUMN rename_rules_json TEXT;
ALTER TABLE combos ADD COLUMN filter_info_nodes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE combos ADD COLUMN custom_rules TEXT;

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

DROP TABLE IF EXISTS legacy_subs;

INSERT INTO meta (key, value) VALUES ('schema_version', '3')
ON CONFLICT(key) DO UPDATE SET value = excluded.value;
