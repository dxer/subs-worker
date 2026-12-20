-- D1 schema v2（与 src/db.ts 中的 UPGRADE_ALTERS 保持一致）
DROP INDEX IF EXISTS idx_combo_items_combo;

ALTER TABLE sources ADD COLUMN auto_refresh INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sources ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;

ALTER TABLE combos ADD COLUMN prefixes_json TEXT;
ALTER TABLE combos ADD COLUMN sort_mode TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE combos ADD COLUMN access_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE combos ADD COLUMN last_accessed_at INTEGER;
ALTER TABLE combos ADD COLUMN expires_at INTEGER;

INSERT INTO meta (key, value) VALUES ('schema_version', '2')
ON CONFLICT(key) DO UPDATE SET value = excluded.value;
