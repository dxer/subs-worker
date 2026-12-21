import type {
  BackupPayload,
  ComboItem,
  ComboRecord,
  ComboRule,
  ComboSortMode,
  Env,
  ProxyNode,
  ProxyType,
  RenameRule,
  AccessLogEntry,
  SourceRecord,
  SourceSummary,
} from "./types";
import { applyRenameRules, isInfoNodeName, sanitizeCustomRules, sanitizeRenameRules } from "./node-transforms";

export function randomId(byteLen = 12): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/* ----------------------------- SQL 小工具 ----------------------------- */

function placeholders(n: number): string {
  return Array.from({ length: n }, () => "?").join(",");
}

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/** 节点列表是否完全一致（按顺序比较 uri）；用于避免仅改名/刷新内容未变时重写全部节点行。 */
export function sameNodeUris(a: ProxyNode[], b: ProxyNode[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i]?.uri !== b[i]?.uri) return false;
  }
  return true;
}

/**
 * 合并执行多组语句：每组（如一个订阅源的 source+nodes）保持在同一 batch 内原子执行，
 * 同时把多个小组合并到较大的 batch 中，减少 D1 单次调用的查询次数（免费档上限 50 条）。
 */
export async function writeStatementGroups(
  env: Env,
  groups: D1PreparedStatement[][],
  maxStatements = 500
): Promise<void> {
  let pending: D1PreparedStatement[] = [];
  const flush = async () => {
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    await env.SUBS.batch(batch);
  };
  for (const group of groups) {
    if (!group || group.length === 0) continue;
    if (pending.length > 0 && pending.length + group.length > maxStatements) await flush();
    pending.push(...group);
  }
  await flush();
}

function dedupeNodes(nodes: ProxyNode[]): ProxyNode[] {
  const seen = new Set<string>();
  const out: ProxyNode[] = [];
  for (const n of nodes) {
    if (!n || typeof n.uri !== "string" || !n.uri || seen.has(n.uri)) continue;
    seen.add(n.uri);
    out.push(n);
  }
  return out;
}

function parseNodeRows(rows: { node_json?: string }[]): ProxyNode[] {
  const out: ProxyNode[] = [];
  for (const row of rows) {
    if (!row?.node_json) continue;
    try {
      const node = JSON.parse(row.node_json) as ProxyNode;
      if (node && typeof node.uri === "string" && node.uri) out.push(node);
    } catch {
      /* skip corrupted row */
    }
  }
  return out;
}

async function resolveUserId(env: Env, userId?: number): Promise<number> {
  if (typeof userId === "number" && userId > 0) return userId;
  const row = await env.SUBS.prepare("SELECT id FROM users ORDER BY id LIMIT 1").first<{ id: number }>();
  return row?.id ?? 1;
}

/* ----------------------------- 订阅源 ----------------------------- */

interface SourceRow {
  id: string;
  user_id: number;
  name: string;
  type: string;
  url: string | null;
  node_count: number;
  last_error: string | null;
  last_fetched_at: number | null;
  auto_refresh: number;
  fail_count: number;
  userinfo: string | null;
  created_at: number;
  updated_at: number;
}

const SOURCE_COLUMNS =
  "id, user_id, name, type, url, node_count, last_error, last_fetched_at, auto_refresh, fail_count, userinfo, created_at, updated_at";

function rowToSummary(row: SourceRow): SourceSummary {
  return {
    id: row.id,
    name: row.name,
    type: row.type === "online" ? "online" : "local",
    ...(row.url ? { url: row.url } : {}),
    nodeCount: Number(row.node_count) || 0,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    ...(row.last_fetched_at ? { lastFetchedAt: Number(row.last_fetched_at) } : {}),
    ...(row.last_error ? { lastError: row.last_error } : {}),
    autoRefresh: row.auto_refresh !== 0,
    failCount: Number(row.fail_count) || 0,
    ...(row.userinfo ? { userinfo: row.userinfo } : {}),
  };
}

function rowToRecord(row: SourceRow, nodes: ProxyNode[]): SourceRecord {
  return {
    id: row.id,
    userId: Number(row.user_id),
    name: row.name,
    type: row.type === "online" ? "online" : "local",
    ...(row.url ? { url: row.url } : {}),
    nodes,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    ...(row.last_fetched_at ? { lastFetchedAt: Number(row.last_fetched_at) } : {}),
    ...(row.last_error ? { lastError: row.last_error } : {}),
    autoRefresh: row.auto_refresh !== 0,
    failCount: Number(row.fail_count) || 0,
    ...(row.userinfo ? { userinfo: row.userinfo } : {}),
  };
}

export function buildSourceStatements(
  db: D1Database,
  rec: SourceRecord,
  userId: number
): D1PreparedStatement[] {
  const nodes = dedupeNodes(rec.nodes);
  const now = rec.updatedAt || Date.now();
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO sources (id, user_id, name, type, url, node_count, last_error, last_fetched_at, auto_refresh, fail_count, userinfo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           type = excluded.type,
           url = excluded.url,
           node_count = excluded.node_count,
           last_error = excluded.last_error,
           last_fetched_at = COALESCE(excluded.last_fetched_at, sources.last_fetched_at),
           auto_refresh = excluded.auto_refresh,
           fail_count = excluded.fail_count,
           userinfo = COALESCE(excluded.userinfo, sources.userinfo),
           updated_at = excluded.updated_at`
      )
      .bind(
        rec.id,
        userId,
        rec.name,
        rec.type === "online" ? "online" : "local",
        rec.url ?? null,
        nodes.length,
        rec.lastError ?? null,
        rec.lastFetchedAt ?? null,
        rec.autoRefresh === false ? 0 : 1,
        rec.failCount ?? 0,
        rec.userinfo ?? null,
        rec.createdAt || now,
        now
      ),
    db.prepare("DELETE FROM nodes WHERE source_id = ?").bind(rec.id),
  ];
  nodes.forEach((node, index) => {
    stmts.push(
      db
        .prepare(
          `INSERT INTO nodes (source_id, uri, node_id, position, type, name, server, port, node_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          rec.id,
          node.uri,
          node.id || "",
          index,
          node.type,
          node.name || "",
          node.server || "",
          Number(node.port) || 0,
          JSON.stringify(node)
        )
    );
  });
  return stmts;
}

/** 原子写入订阅源与其全部节点（source + nodes 在同一 batch 内）。 */
export async function saveSource(env: Env, rec: SourceRecord): Promise<void> {
  rec.nodes = dedupeNodes(rec.nodes);
  const userId = await resolveUserId(env, rec.userId);
  await env.SUBS.batch(buildSourceStatements(env.SUBS, rec, userId));
}

/** 仅更新订阅源元信息，不重写节点表（节点 uri 未变化时使用）。 */
export async function updateSourceMeta(env: Env, rec: SourceRecord): Promise<void> {
  const now = rec.updatedAt || Date.now();
  await env.SUBS.prepare(
    `UPDATE sources SET name = ?, type = ?, url = ?, last_error = ?,
       last_fetched_at = COALESCE(?, last_fetched_at),
       auto_refresh = ?, fail_count = ?, userinfo = COALESCE(?, userinfo), updated_at = ?
     WHERE id = ?`
  )
    .bind(
      rec.name,
      rec.type === "online" ? "online" : "local",
      rec.url ?? null,
      rec.lastError ?? null,
      rec.lastFetchedAt ?? null,
      rec.autoRefresh === false ? 0 : 1,
      rec.failCount ?? 0,
      rec.userinfo ?? null,
      now,
      rec.id
    )
    .run();
}

export async function setSourceAutoRefresh(
  env: Env,
  id: string,
  autoRefresh: boolean,
  userId?: number
): Promise<SourceRecord | null> {
  const existing = await getSource(env, id);
  if (!existing || (userId !== undefined && existing.userId !== userId)) return null;
  await env.SUBS.prepare("UPDATE sources SET auto_refresh = ? WHERE id = ?")
    .bind(autoRefresh ? 1 : 0, id)
    .run();
  return { ...existing, autoRefresh };
}

export async function getSource(env: Env, id: string): Promise<SourceRecord | null> {
  const [srcRes, nodeRes] = await env.SUBS.batch([
    env.SUBS.prepare(`SELECT ${SOURCE_COLUMNS} FROM sources WHERE id = ?`).bind(id),
    env.SUBS.prepare("SELECT node_json FROM nodes WHERE source_id = ? ORDER BY position").bind(id),
  ]);
  const row = ((srcRes.results ?? []) as SourceRow[])[0];
  if (!row) return null;
  const nodes = parseNodeRows((nodeRes.results ?? []) as { node_json: string }[]);
  return rowToRecord(row, nodes);
}

/** 订阅列表摘要：单条查询，不读取节点数据。 */
export async function listSources(env: Env, userId?: number): Promise<SourceSummary[]> {
  const sql = `SELECT ${SOURCE_COLUMNS} FROM sources ${
    userId ? "WHERE user_id = ?" : ""
  } ORDER BY created_at DESC`;
  const stmt = userId ? env.SUBS.prepare(sql).bind(userId) : env.SUBS.prepare(sql);
  const res = await stmt.all<SourceRow>();
  return ((res.results ?? []) as SourceRow[]).map(rowToSummary);
}

/** 读取订阅源及其节点明细（备份、批量刷新、动态规则用）。 */
export async function listSourcesFull(env: Env, userId?: number): Promise<SourceRecord[]> {
  const srcSql = `SELECT ${SOURCE_COLUMNS} FROM sources ${
    userId ? "WHERE user_id = ?" : ""
  } ORDER BY created_at DESC`;
  const nodeSql = userId
    ? `SELECT n.source_id AS source_id, n.node_json AS node_json
       FROM nodes n JOIN sources s ON s.id = n.source_id
       WHERE s.user_id = ? ORDER BY n.source_id, n.position`
    : "SELECT source_id, node_json FROM nodes ORDER BY source_id, position";
  const [srcRes, nodeRes] = await env.SUBS.batch([
    userId ? env.SUBS.prepare(srcSql).bind(userId) : env.SUBS.prepare(srcSql),
    userId ? env.SUBS.prepare(nodeSql).bind(userId) : env.SUBS.prepare(nodeSql),
  ]);
  const rows = (srcRes.results ?? []) as SourceRow[];
  if (rows.length === 0) return [];
  const nodesBySource = new Map<string, ProxyNode[]>();
  for (const nr of (nodeRes.results ?? []) as { source_id: string; node_json: string }[]) {
    let list = nodesBySource.get(nr.source_id);
    if (!list) {
      list = [];
      nodesBySource.set(nr.source_id, list);
    }
    try {
      const node = JSON.parse(nr.node_json) as ProxyNode;
      if (node && typeof node.uri === "string") list.push(node);
    } catch {
      /* skip corrupted row */
    }
  }
  return rows.map((row) => rowToRecord(row, nodesBySource.get(row.id) ?? []));
}

/** 按 id 批量读取订阅源及其节点（每批 50 个 id，避免超出 100 个绑定参数上限）。 */
export async function getSourcesByIds(
  env: Env,
  ids: string[],
  userId?: number
): Promise<SourceRecord[]> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return [];
  const out: SourceRecord[] = [];
  for (const group of chunks(unique, 50)) {
    const ph = placeholders(group.length);
    const ownerParam = userId !== undefined ? [userId] : [];
    const srcSql = `SELECT ${SOURCE_COLUMNS} FROM sources WHERE id IN (${ph})${
      userId !== undefined ? " AND user_id = ?" : ""
    }`;
    const nodeSql = `SELECT source_id, node_json FROM nodes WHERE source_id IN (${ph})${
      userId !== undefined ? " AND source_id IN (SELECT id FROM sources WHERE user_id = ?)" : ""
    } ORDER BY source_id, position`;
    const [srcRes, nodeRes] = await env.SUBS.batch([
      env.SUBS.prepare(srcSql).bind(...group, ...ownerParam),
      env.SUBS.prepare(nodeSql).bind(...group, ...ownerParam),
    ]);
    const nodesBySource = new Map<string, ProxyNode[]>();
    for (const nr of (nodeRes.results ?? []) as { source_id: string; node_json: string }[]) {
      let list = nodesBySource.get(nr.source_id);
      if (!list) {
        list = [];
        nodesBySource.set(nr.source_id, list);
      }
      try {
        const node = JSON.parse(nr.node_json) as ProxyNode;
        if (node && typeof node.uri === "string") list.push(node);
      } catch {
        /* skip corrupted row */
      }
    }
    for (const row of (srcRes.results ?? []) as SourceRow[]) {
      out.push(rowToRecord(row, nodesBySource.get(row.id) ?? []));
    }
  }
  return out;
}

export async function updateSourceError(
  env: Env,
  id: string,
  message?: string,
  incrementFail = true
): Promise<void> {
  if (message && incrementFail) {
    await env.SUBS.prepare(
      "UPDATE sources SET last_error = ?, fail_count = fail_count + 1 WHERE id = ?"
    )
      .bind(message, id)
      .run();
    return;
  }
  await env.SUBS.prepare("UPDATE sources SET last_error = ? WHERE id = ?")
    .bind(message ?? null, id)
    .run();
}

export async function deleteSource(env: Env, id: string, userId?: number): Promise<void> {
  if (userId !== undefined) {
    const existing = await getSource(env, id);
    if (!existing || existing.userId !== userId) return;
  }
  await env.SUBS.batch([
    env.SUBS.prepare("DELETE FROM nodes WHERE source_id = ?").bind(id),
    env.SUBS.prepare("DELETE FROM sources WHERE id = ?").bind(id),
  ]);
}

/* ----------------------------- 组合订阅 ----------------------------- */

interface ComboRow {
  id: string;
  user_id: number;
  name: string;
  dedupe: number;
  enabled: number;
  node_count: number;
  missing_count: number;
  prefixes_json: string | null;
  rename_rules_json: string | null;
  filter_info_nodes: number;
  custom_rules: string | null;
  sort_mode: string | null;
  access_count: number;
  last_accessed_at: number | null;
  expires_at: number | null;
  created_at: number;
  updated_at: number;
}

interface ComboItemRow {
  combo_id: string;
  group_pos: number;
  source_id: string;
  uri: string;
}

interface ComboRuleRow {
  combo_id: string;
  source_id: string;
  include: string | null;
  exclude: string | null;
  types: string | null;
}

const COMBO_COLUMNS =
  "id, user_id, name, dedupe, enabled, node_count, missing_count, prefixes_json, rename_rules_json, filter_info_nodes, custom_rules, sort_mode, access_count, last_accessed_at, expires_at, created_at, updated_at";

function parseRenameRulesJson(raw: string | null): RenameRule[] | undefined {
  if (!raw) return undefined;
  try {
    const cleaned = sanitizeRenameRules(JSON.parse(raw));
    return cleaned.length > 0 ? cleaned : undefined;
  } catch {
    return undefined;
  }
}

function parsePrefixesJson(raw: string | null): Record<string, string> | undefined {
  if (!raw) return undefined;
  try {
    const obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return undefined;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (typeof v === "string" && v.trim()) out[k] = v.slice(0, 32);
    }
    return Object.keys(out).length ? out : undefined;
  } catch {
    return undefined;
  }
}

function normalizeSortMode(v: string | null | undefined): ComboSortMode {
  if (v === "region" || v === "name") return v;
  return "manual";
}

function parseRuleRow(row: ComboRuleRow): ComboRule {
  const rule: ComboRule = { sourceId: row.source_id };
  if (row.include) rule.include = row.include;
  if (row.exclude) rule.exclude = row.exclude;
  if (row.types) {
    try {
      const types = JSON.parse(row.types);
      if (Array.isArray(types) && types.length > 0) rule.types = types as ProxyType[];
    } catch {
      /* ignore malformed types */
    }
  }
  return rule;
}

function buildCombo(
  row: ComboRow,
  itemRows: ComboItemRow[],
  ruleRows: ComboRuleRow[]
): ComboRecord {
  const itemsByCombo = new Map<string, ComboItem[]>();
  const lastGroup = new Map<string, { pos: number; item: ComboItem }>();
  for (const ir of itemRows) {
    if (ir.combo_id !== row.id) continue;
    let groups = itemsByCombo.get(ir.combo_id);
    if (!groups) {
      groups = [];
      itemsByCombo.set(ir.combo_id, groups);
    }
    let lg = lastGroup.get(ir.combo_id);
    if (!lg || lg.pos !== ir.group_pos) {
      const item: ComboItem = { sourceId: ir.source_id, uris: [] };
      groups.push(item);
      lg = { pos: ir.group_pos, item };
      lastGroup.set(ir.combo_id, lg);
    }
    lg.item.uris.push(ir.uri);
  }
  const rules = ruleRows.filter((r) => r.combo_id === row.id).map(parseRuleRow);
  const dedupe = Boolean(row.dedupe);
  const prefixes = parsePrefixesJson(row.prefixes_json);
  const renameRules = parseRenameRulesJson(row.rename_rules_json);
  const filterInfoNodes = Boolean(row.filter_info_nodes);
  const customRules = row.custom_rules || undefined;
  const sortMode = normalizeSortMode(row.sort_mode);
  return {
    id: row.id,
    userId: Number(row.user_id),
    name: row.name,
    items: itemsByCombo.get(row.id) ?? [],
    ...(rules.length ? { rules } : {}),
    dedupe,
    enabled: Boolean(row.enabled),
    nodeCount: Number(row.node_count) || 0,
    missingCount: Number(row.missing_count) || 0,
    ...(prefixes ? { prefixes } : {}),
    ...(renameRules ? { renameRules } : {}),
    filterInfoNodes,
    ...(customRules ? { customRules } : {}),
    sortMode,
    accessCount: Number(row.access_count) || 0,
    ...(row.last_accessed_at ? { lastAccessedAt: Number(row.last_accessed_at) } : {}),
    ...(row.expires_at ? { expiresAt: Number(row.expires_at) } : {}),
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

export function buildComboStatements(
  db: D1Database,
  rec: ComboRecord,
  userId: number
): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [];
  const now = rec.updatedAt || Date.now();
  const prefixesJson =
    rec.prefixes && Object.keys(rec.prefixes).length > 0 ? JSON.stringify(rec.prefixes) : null;
  const cleanRename = sanitizeRenameRules(rec.renameRules);
  const renameRulesJson = cleanRename.length > 0 ? JSON.stringify(cleanRename) : null;
  const customRules = sanitizeCustomRules(rec.customRules) ?? null;
  stmts.push(
    db
      .prepare(
        `INSERT INTO combos (id, user_id, name, dedupe, enabled, node_count, missing_count, prefixes_json, rename_rules_json, filter_info_nodes, custom_rules, sort_mode, access_count, last_accessed_at, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           dedupe = excluded.dedupe,
           enabled = excluded.enabled,
           node_count = excluded.node_count,
           missing_count = excluded.missing_count,
           prefixes_json = excluded.prefixes_json,
           rename_rules_json = excluded.rename_rules_json,
           filter_info_nodes = excluded.filter_info_nodes,
           custom_rules = excluded.custom_rules,
           sort_mode = excluded.sort_mode,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`
      )
      .bind(
        rec.id,
        userId,
        rec.name,
        rec.dedupe ? 1 : 0,
        rec.enabled === false ? 0 : 1,
        rec.nodeCount ?? 0,
        rec.missingCount ?? 0,
        prefixesJson,
        renameRulesJson,
        rec.filterInfoNodes ? 1 : 0,
        customRules,
        normalizeSortMode(rec.sortMode),
        rec.accessCount ?? 0,
        rec.lastAccessedAt ?? null,
        rec.expiresAt ?? null,
        rec.createdAt || now,
        now
      )
  );
  stmts.push(db.prepare("DELETE FROM combo_items WHERE combo_id = ?").bind(rec.id));
  rec.items.forEach((item, groupPos) => {
    item.uris.forEach((uri, uriPos) => {
      stmts.push(
        db
          .prepare(
            "INSERT INTO combo_items (combo_id, group_pos, source_id, uri, uri_pos) VALUES (?, ?, ?, ?, ?)"
          )
          .bind(rec.id, groupPos, item.sourceId, uri, uriPos)
      );
    });
  });
  stmts.push(db.prepare("DELETE FROM combo_rules WHERE combo_id = ?").bind(rec.id));
  (rec.rules || []).forEach((rule, idx) => {
    stmts.push(
      db
        .prepare(
          "INSERT INTO combo_rules (combo_id, position, source_id, include, exclude, types) VALUES (?, ?, ?, ?, ?, ?)"
        )
        .bind(
          rec.id,
          idx,
          rule.sourceId,
          rule.include ?? null,
          rule.exclude ?? null,
          rule.types && rule.types.length ? JSON.stringify(rule.types) : null
        )
    );
  });
  return stmts;
}

/** 原子写入组合订阅及 items / rules（同一 batch）。 */
export async function saveCombo(env: Env, rec: ComboRecord): Promise<void> {
  const userId = await resolveUserId(env, rec.userId);
  await env.SUBS.batch(buildComboStatements(env.SUBS, rec, userId));
}

/** 仅切换启用状态（单条 UPDATE，不重写 items/rules）。 */
export async function setComboEnabled(
  env: Env,
  id: string,
  enabled?: boolean,
  userId?: number
): Promise<ComboRecord | null> {
  const existing = await getCombo(env, id);
  if (!existing || (userId !== undefined && existing.userId !== userId)) return null;
  const nextEnabled = enabled === undefined ? existing.enabled === false : enabled;
  const now = Date.now();
  await env.SUBS.prepare("UPDATE combos SET enabled = ?, updated_at = ? WHERE id = ?")
    .bind(nextEnabled ? 1 : 0, now, id)
    .run();
  return { ...existing, enabled: nextEnabled, updatedAt: now };
}

export async function getCombo(env: Env, id: string): Promise<ComboRecord | null> {
  const [cRes, iRes, rRes] = await env.SUBS.batch([
    env.SUBS.prepare(`SELECT ${COMBO_COLUMNS} FROM combos WHERE id = ?`).bind(id),
    env.SUBS.prepare(
      "SELECT combo_id, group_pos, source_id, uri FROM combo_items WHERE combo_id = ? ORDER BY group_pos, uri_pos"
    ).bind(id),
    env.SUBS.prepare(
      "SELECT combo_id, source_id, include, exclude, types FROM combo_rules WHERE combo_id = ? ORDER BY position"
    ).bind(id),
  ]);
  const row = ((cRes.results ?? []) as ComboRow[])[0];
  if (!row) return null;
  return buildCombo(
    row,
    (iRes.results ?? []) as ComboItemRow[],
    (rRes.results ?? []) as ComboRuleRow[]
  );
}

export async function listCombos(env: Env, userId?: number): Promise<ComboRecord[]> {
  const where = userId ? "WHERE user_id = ?" : "";
  const comboSql = `SELECT ${COMBO_COLUMNS} FROM combos ${where} ORDER BY created_at DESC`;
  const itemSql = `SELECT ci.combo_id AS combo_id, ci.group_pos AS group_pos, ci.source_id AS source_id, ci.uri AS uri
    FROM combo_items ci JOIN combos c ON c.id = ci.combo_id ${
      userId ? "WHERE c.user_id = ?" : ""
    } ORDER BY ci.combo_id, ci.group_pos, ci.uri_pos`;
  const ruleSql = `SELECT cr.combo_id AS combo_id, cr.source_id AS source_id, cr.include AS include, cr.exclude AS exclude, cr.types AS types
    FROM combo_rules cr JOIN combos c ON c.id = cr.combo_id ${
      userId ? "WHERE c.user_id = ?" : ""
    } ORDER BY cr.combo_id, cr.position`;
  const [cRes, iRes, rRes] = await env.SUBS.batch([
    userId ? env.SUBS.prepare(comboSql).bind(userId) : env.SUBS.prepare(comboSql),
    userId ? env.SUBS.prepare(itemSql).bind(userId) : env.SUBS.prepare(itemSql),
    userId ? env.SUBS.prepare(ruleSql).bind(userId) : env.SUBS.prepare(ruleSql),
  ]);
  const rows = (cRes.results ?? []) as ComboRow[];
  if (rows.length === 0) return [];
  const itemRows = (iRes.results ?? []) as ComboItemRow[];
  const ruleRows = (rRes.results ?? []) as ComboRuleRow[];
  return rows.map((row) => buildCombo(row, itemRows, ruleRows));
}

export async function deleteCombo(env: Env, id: string, userId?: number): Promise<void> {
  const cond = userId !== undefined ? "id = ? AND user_id = ?" : "id = ?";
  const params = userId !== undefined ? [id, userId] : [id];
  await env.SUBS.batch([
    env.SUBS.prepare(
      `DELETE FROM combo_items WHERE combo_id IN (SELECT id FROM combos WHERE ${cond})`
    ).bind(...params),
    env.SUBS.prepare(
      `DELETE FROM combo_rules WHERE combo_id IN (SELECT id FROM combos WHERE ${cond})`
    ).bind(...params),
    env.SUBS.prepare(`DELETE FROM combos WHERE ${cond}`).bind(...params),
  ]);
}

export async function recordComboAccess(
  env: Env,
  id: string,
  meta?: { target?: string; userAgent?: string; ip?: string; status?: number }
): Promise<void> {
  const now = Date.now();
  const stmts: D1PreparedStatement[] = [
    env.SUBS.prepare(
      "UPDATE combos SET access_count = access_count + 1, last_accessed_at = ? WHERE id = ?"
    ).bind(now, id),
  ];
  if (meta) {
    stmts.push(
      env.SUBS.prepare(
        "INSERT INTO access_logs (combo_id, target, user_agent, ip, status, created_at) VALUES (?, ?, ?, ?, ?, ?)"
      ).bind(
        id,
        String(meta.target || "base64").slice(0, 32),
        meta.userAgent ? String(meta.userAgent).slice(0, 180) : null,
        meta.ip ? String(meta.ip).slice(0, 64) : null,
        meta.status ?? 200,
        now
      )
    );
  }
  await env.SUBS.batch(stmts);
}

export async function listComboAccessLogs(
  env: Env,
  comboId: string,
  limit = 30
): Promise<AccessLogEntry[]> {
  const cap = Math.max(1, Math.min(100, limit));
  const res = await env.SUBS.prepare(
    "SELECT id, combo_id, target, user_agent, ip, status, created_at FROM access_logs WHERE combo_id = ? ORDER BY created_at DESC, id DESC LIMIT ?"
  )
    .bind(comboId, cap)
    .all<{
      id: number;
      combo_id: string;
      target: string;
      user_agent: string | null;
      ip: string | null;
      status: number;
      created_at: number;
    }>();
  return (res.results ?? []).map((r) => ({
    id: Number(r.id),
    comboId: r.combo_id,
    target: r.target,
    ...(r.user_agent ? { userAgent: r.user_agent } : {}),
    ...(r.ip ? { ip: r.ip } : {}),
    status: Number(r.status),
    createdAt: Number(r.created_at),
  }));
}

export async function rotateComboId(
  env: Env,
  oldId: string,
  userId?: number
): Promise<ComboRecord | null> {
  const existing = await getCombo(env, oldId);
  if (!existing || (userId !== undefined && existing.userId !== userId)) return null;
  const newId = randomId();
  const now = Date.now();
  await env.SUBS.batch([
    env.SUBS.prepare(
      `INSERT INTO combos (id, user_id, name, dedupe, enabled, node_count, missing_count, prefixes_json, rename_rules_json, filter_info_nodes, custom_rules, sort_mode, access_count, last_accessed_at, expires_at, created_at, updated_at)
       SELECT ?, user_id, name, dedupe, enabled, node_count, missing_count, prefixes_json, rename_rules_json, filter_info_nodes, custom_rules, sort_mode, 0, NULL, expires_at, created_at, ?
       FROM combos WHERE id = ?`
    ).bind(newId, now, oldId),
    env.SUBS.prepare(
      `INSERT INTO combo_items (combo_id, group_pos, source_id, uri, uri_pos)
       SELECT ?, group_pos, source_id, uri, uri_pos FROM combo_items WHERE combo_id = ?`
    ).bind(newId, oldId),
    env.SUBS.prepare(
      `INSERT INTO combo_rules (combo_id, position, source_id, include, exclude, types)
       SELECT ?, position, source_id, include, exclude, types FROM combo_rules WHERE combo_id = ?`
    ).bind(newId, oldId),
    env.SUBS.prepare("DELETE FROM combo_items WHERE combo_id = ?").bind(oldId),
    env.SUBS.prepare("DELETE FROM combo_rules WHERE combo_id = ?").bind(oldId),
    env.SUBS.prepare("DELETE FROM combos WHERE id = ?").bind(oldId),
  ]);
  return getCombo(env, newId);
}

/* ----------------------------- 地区识别与节点指纹 ----------------------------- */

export const REGION_ORDER = ["🇭🇰 香港", "🇹🇼 台湾", "🇯🇵 日本", "🇸🇬 新加坡", "🇺🇸 美国", "🇰🇷 韩国", "🇬🇧 英国", "🇩🇪 德国", "🌍 其他"];

const REGION_MATCHERS: [string, RegExp][] = [
  ["🇭🇰 香港", /(?:香港|hong\s*kong|\bhk\b|\bhkg\b|🇭🇰)/i],
  ["🇹🇼 台湾", /(?:台湾|台灣|taiwan|\btw\b|\btpe\b|🇹🇼)/i],
  ["🇯🇵 日本", /(?:日本|japan|\bjp\b|\btokyo\b|\bosaka\b|\bnrt\b|\bhnd\b|\bkix\b|🇯🇵)/i],
  ["🇸🇬 新加坡", /(?:新加坡|狮城|singapore|\bsg\b|\bsin\b|🇸🇬)/i],
  ["🇺🇸 美国", /(?:美国|united\s*states|\busa?\b|\blax\b|\bsfo\b|\bsjc\b|\bsea\b|\bnyc\b|\bord\b|🇺🇸)/i],
  ["🇰🇷 韩国", /(?:韩国|韓國|korea|\bkr\b|\bseoul\b|\bicn\b|🇰🇷)/i],
  ["🇬🇧 英国", /(?:英国|united\s*kingdom|\buk\b|\bgb\b|\blondon\b|\blhr\b|🇬🇧)/i],
  ["🇩🇪 德国", /(?:德国|germany|\bde\b|\bfrankfurt\b|\bfra\b|🇩🇪)/i],
];

export function detectNodeRegion(name: string): string {
  const s = name || "";
  for (const [label, re] of REGION_MATCHERS) {
    if (re.test(s)) return label;
  }
  return "🌍 其他";
}

function nodeFingerprint(n: ProxyNode): string {
  const cred = n.uuid || n.password || n.psk || "";
  return `${n.type}|${(n.server || "").toLowerCase()}|${n.port}|${cred}`;
}

/** 从历史 uri 尝试抽取轻量指纹（用于在线源微调名称/非关键参数后的回退匹配）。 */
function uriFingerprint(uri: string): string | null {
  try {
    if (/^vmess:\/\//i.test(uri)) {
      const raw = uri.slice("vmess://".length).split("#")[0];
      let s = raw.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
      while (s.length % 4) s += "=";
      const j = JSON.parse(atob(s)) as Record<string, unknown>;
      return `vmess|${String(j.add || "").toLowerCase()}|${Number(j.port) || 0}|${String(j.id || "")}`;
    }
    const m = /^(vless|trojan|hysteria2|hy2|tuic|anytls|trusttunnel|tt|snell):\/\//i.exec(uri);
    if (!m) return null;
    let type = m[1].toLowerCase();
    if (type === "hy2") type = "hysteria2";
    if (type === "tt") type = "trusttunnel";
    const u = new URL(uri.replace(/^[A-Za-z0-9]+:\/\//, "http://"));
    const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const port = Number(u.port) || 443;
    const cred = decodeURIComponent(u.username || "") || decodeURIComponent(u.password || "");
    return `${type}|${host}|${port}|${cred}`;
  } catch {
    return null;
  }
}

/* ----------------------------- 组合解析 ----------------------------- */

export interface ResolvedCombo {
  nodes: ProxyNode[];
  missingCount: number;
  userinfo?: string;
}

function splitKeywords(pattern?: string): string[] {
  if (!pattern) return [];
  return pattern
    .split("|")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function matchRuleNodes(nodes: ProxyNode[], rule: ComboRule): ProxyNode[] {
  const inc = splitKeywords(rule.include);
  const exc = splitKeywords(rule.exclude);
  const types = rule.types && rule.types.length > 0 ? new Set(rule.types) : null;

  return nodes.filter((n) => {
    if (types && !types.has(n.type)) return false;
    const hay = `${n.name} ${n.server}`.toLowerCase();
    if (inc.length > 0 && !inc.some((kw) => hay.includes(kw))) return false;
    if (exc.length > 0 && exc.some((kw) => hay.includes(kw))) return false;
    return true;
  });
}

function withPrefix(node: ProxyNode, prefix?: string): ProxyNode {
  if (!prefix) return node;
  return { ...node, name: `${prefix}${node.name || node.server}` };
}

/** 纯内存解析：给定已加载的订阅源集合，算出手动选择（含指纹回退） + 动态规则 + 前缀 + 去重 + 排序后的节点。 */
export function resolveComboWithSources(
  combo: ComboRecord,
  sourceMap: Map<string, SourceRecord>,
  allSources: SourceRecord[]
): ResolvedCombo {
  const rules = combo.rules || [];
  const out: ProxyNode[] = [];
  const seenUri = new Set<string>();
  const seenEndpoint = new Set<string>();
  const dedupeEndpoint = Boolean(combo.dedupe);
  const filterInfo = Boolean(combo.filterInfoNodes);
  const prefixes = combo.prefixes || {};
  let missingCount = 0;
  let userinfo: string | undefined;
  const seenSourceIds = new Set<string>();
  const trackUserinfo = (source: SourceRecord) => {
    if (!userinfo && source.type === "online" && source.userinfo) userinfo = source.userinfo;
    seenSourceIds.add(source.id);
  };

  // 按 sourceId 缓存 uri 与指纹索引，避免同一订阅源多个 item 重复构建 Map
  const uriIndexCache = new Map<string, Map<string, ProxyNode>>();
  const fpIndexCache = new Map<string, Map<string, ProxyNode>>();
  const getIndexes = (source: SourceRecord) => {
    let byUri = uriIndexCache.get(source.id);
    let byFp = fpIndexCache.get(source.id);
    if (!byUri || !byFp) {
      byUri = new Map();
      byFp = new Map();
      for (const node of source.nodes) {
        if (!byUri.has(node.uri)) byUri.set(node.uri, node);
        const fp = nodeFingerprint(node);
        if (!byFp.has(fp)) byFp.set(fp, node);
      }
      uriIndexCache.set(source.id, byUri);
      fpIndexCache.set(source.id, byFp);
    }
    return { byUri, byFp };
  };

  const pushNode = (node: ProxyNode, sourceId: string) => {
    if (filterInfo && isInfoNodeName(node.name)) return;
    if (seenUri.has(node.uri)) return;
    if (dedupeEndpoint) {
      const ep = `${node.type}|${node.server.toLowerCase()}|${node.port}`;
      if (seenEndpoint.has(ep)) return;
      seenEndpoint.add(ep);
    }
    seenUri.add(node.uri);
    out.push(withPrefix(node, prefixes[sourceId]));
  };

  for (const item of combo.items) {
    const source = sourceMap.get(item.sourceId);
    if (!source) {
      missingCount += item.uris.length;
      continue;
    }
    trackUserinfo(source);
    const { byUri, byFp } = getIndexes(source);
    for (const uri of item.uris) {
      let node = byUri.get(uri);
      if (!node) {
        const fp = uriFingerprint(uri);
        if (fp) node = byFp.get(fp);
      }
      if (!node) missingCount++;
      else pushNode(node, source.id);
    }
  }

  for (const rule of rules) {
    const targets =
      rule.sourceId === "*"
        ? allSources
        : sourceMap.has(rule.sourceId)
        ? [sourceMap.get(rule.sourceId)!]
        : [];
    for (const src of targets) {
      trackUserinfo(src);
      for (const node of matchRuleNodes(src.nodes, rule)) pushNode(node, src.id);
    }
  }

  const finalNodes = combo.renameRules?.length ? applyRenameRules(out, combo.renameRules) : out;

  const sortMode = normalizeSortMode(combo.sortMode);
  if (sortMode === "region") {
    const orderMap = new Map(REGION_ORDER.map((r, i) => [r, i]));
    finalNodes.sort((a, b) => {
      const ra = orderMap.get(detectNodeRegion(a.name)) ?? REGION_ORDER.length;
      const rb = orderMap.get(detectNodeRegion(b.name)) ?? REGION_ORDER.length;
      if (ra !== rb) return ra - rb;
      return (a.name || "").localeCompare(b.name || "", "zh-CN");
    });
  } else if (sortMode === "name") {
    finalNodes.sort((a, b) => (a.name || "").localeCompare(b.name || "", "zh-CN"));
  }

  return { nodes: finalNodes, missingCount, userinfo };
}

/** 并行批量读取所需订阅源并解析组合节点。 */
export async function resolveComboDetails(env: Env, combo: ComboRecord): Promise<ResolvedCombo> {
  const rules = combo.rules || [];
  const needAll = rules.some((r) => r.sourceId === "*");
  const sourceMap = new Map<string, SourceRecord>();
  let allSources: SourceRecord[] = [];
  const ownerId = combo.userId;

  if (needAll) {
    allSources = await listSourcesFull(env, ownerId);
    for (const s of allSources) sourceMap.set(s.id, s);
  } else {
    const ids = new Set<string>();
    for (const it of combo.items) if (it.sourceId) ids.add(it.sourceId);
    for (const r of rules) if (r.sourceId && r.sourceId !== "*") ids.add(r.sourceId);
    const fetched = await getSourcesByIds(env, Array.from(ids), ownerId);
    for (const s of fetched) sourceMap.set(s.id, s);
    allSources = fetched;
  }

  return resolveComboWithSources(combo, sourceMap, allSources);
}

export async function resolveComboNodes(env: Env, combo: ComboRecord): Promise<ProxyNode[]> {
  const { nodes } = await resolveComboDetails(env, combo);
  return nodes;
}

/** 当订阅源变更或删除时，同步受影响组合的缓存 nodeCount 与 missingCount（按用户分组，各加载一次源节点）。 */
export async function refreshAffectedComboCounts(env: Env, sourceId?: string): Promise<void> {
  const combos = await listCombos(env);
  const affected = sourceId
    ? combos.filter(
        (c) =>
          c.items.some((it) => it.sourceId === sourceId) ||
          (c.rules || []).some((r) => r.sourceId === sourceId || r.sourceId === "*")
      )
    : combos;
  if (affected.length === 0) return;

  const byUser = new Map<number | undefined, ComboRecord[]>();
  for (const c of affected) {
    const list = byUser.get(c.userId) ?? [];
    list.push(c);
    byUser.set(c.userId, list);
  }

  const stmts: D1PreparedStatement[] = [];
  for (const [uid, list] of byUser) {
    const allSources = await listSourcesFull(env, uid);
    const sourceMap = new Map(allSources.map((s) => [s.id, s]));
    for (const c of list) {
      const { nodes, missingCount } = resolveComboWithSources(c, sourceMap, allSources);
      if (c.nodeCount !== nodes.length || c.missingCount !== missingCount) {
        c.nodeCount = nodes.length;
        c.missingCount = missingCount;
        stmts.push(
          env.SUBS.prepare("UPDATE combos SET node_count = ?, missing_count = ? WHERE id = ?").bind(
            nodes.length,
            missingCount,
            c.id
          )
        );
      }
    }
  }
  if (stmts.length > 0) await env.SUBS.batch(stmts);
}

/* ----------------------------- 备份导出 / 导入 ----------------------------- */

export async function exportBackup(env: Env, userId?: number): Promise<BackupPayload> {
  const [sources, combos] = await Promise.all([
    listSourcesFull(env, userId),
    listCombos(env, userId),
  ]);
  return {
    version: 1,
    exportedAt: Date.now(),
    sources: sources.map(({ userId: _userId, ...rest }) => rest),
    combos: combos.map(({ userId: _userId, ...rest }) => rest),
  };
}

const IMPORT_STATEMENT_CHUNK = 500;

export async function importBackup(
  env: Env,
  userId: number,
  sources: SourceRecord[],
  combos: ComboRecord[],
  mode: "merge" | "replace"
): Promise<{ sourcesCount: number; combosCount: number }> {
  const db = env.SUBS;
  const groups: D1PreparedStatement[][] = [];

  if (mode === "replace") {
    const newSourceIds = new Set(sources.map((s) => s.id));
    const newComboIds = new Set(combos.map((c) => c.id));
    const [oldSrcRes, oldComboRes] = await db.batch([
      db.prepare("SELECT id FROM sources WHERE user_id = ?").bind(userId),
      db.prepare("SELECT id FROM combos WHERE user_id = ?").bind(userId),
    ]);
    const deleteStmts: D1PreparedStatement[] = [];
    for (const row of (oldSrcRes.results ?? []) as { id: string }[]) {
      if (!newSourceIds.has(row.id)) {
        deleteStmts.push(db.prepare("DELETE FROM nodes WHERE source_id = ?").bind(row.id));
        deleteStmts.push(db.prepare("DELETE FROM sources WHERE id = ?").bind(row.id));
      }
    }
    for (const row of (oldComboRes.results ?? []) as { id: string }[]) {
      if (!newComboIds.has(row.id)) {
        deleteStmts.push(db.prepare("DELETE FROM combo_items WHERE combo_id = ?").bind(row.id));
        deleteStmts.push(db.prepare("DELETE FROM combo_rules WHERE combo_id = ?").bind(row.id));
        deleteStmts.push(db.prepare("DELETE FROM combos WHERE id = ?").bind(row.id));
      }
    }
    for (const chunk of chunks(deleteStmts, 200)) groups.push(chunk);
  }

  for (const src of sources) {
    groups.push(buildSourceStatements(db, { ...src, userId }, userId));
  }
  for (const combo of combos) {
    groups.push(buildComboStatements(db, { ...combo, userId }, userId));
  }

  await writeStatementGroups(env, groups, IMPORT_STATEMENT_CHUNK);

  return { sourcesCount: sources.length, combosCount: combos.length };
}

/* ----------------------------- 过期数据清理 ----------------------------- */

const LOG_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export async function cleanupExpired(env: Env): Promise<void> {
  const now = Date.now();
  await env.SUBS.batch([
    env.SUBS.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
    env.SUBS.prepare("DELETE FROM rate_limits WHERE reset_at <= ?").bind(now),
    env.SUBS.prepare("DELETE FROM access_logs WHERE created_at <= ?").bind(now - LOG_RETENTION_MS),
  ]);
}
