import type { ComboItem, ComboRecord, ComboRule, Env, ProxyNode, ProxyType, SourceRecord, SubRecord } from "./types";
import { parseUri } from "./parse";
import {
  buildComboStatements,
  buildSourceStatements,
  randomId,
  refreshAffectedComboCounts,
  writeStatementGroups,
} from "./store";
import { MAX_NODES, MAX_URI_LENGTH } from "./security";

export interface MigrateResult {
  sources: number;
  combos: number;
  legacySubs: number;
  credentialsSkipped: boolean;
}

const VALID_TYPES: ProxyType[] = [
  "vmess",
  "vless",
  "trojan",
  "ss",
  "hysteria2",
  "tuic",
  "anytls",
  "trusttunnel",
  "snell",
];

async function listAllKeys(kv: KVNamespace, prefix: string): Promise<string[]> {
  const keys: string[] = [];
  let cursor: string | undefined;
  for (let guard = 0; guard < 1000; guard++) {
    const listing = await kv.list({ prefix, cursor });
    for (const k of listing.keys) keys.push(k.name);
    if (listing.list_complete) break;
    const next = (listing as { cursor?: string }).cursor;
    if (!next || next === cursor) break;
    cursor = next;
  }
  return keys;
}

function parseNodesFromRaw(raw: unknown): ProxyNode[] {
  if (!Array.isArray(raw)) return [];
  const nodes: ProxyNode[] = [];
  const seen = new Set<string>();
  for (const item of raw.slice(0, MAX_NODES)) {
    const uri =
      item && typeof item === "object" && typeof (item as Record<string, unknown>).uri === "string"
        ? String((item as Record<string, unknown>).uri)
        : "";
    if (!uri || uri.length > MAX_URI_LENGTH || seen.has(uri)) continue;
    try {
      const parsed = parseUri(uri);
      if (parsed) {
        seen.add(parsed.uri);
        nodes.push(parsed);
      }
    } catch {
      /* skip invalid node */
    }
  }
  return nodes;
}

function sanitizeRules(raw: unknown): ComboRule[] {
  if (!Array.isArray(raw)) return [];
  const rules: ComboRule[] = [];
  for (const item of raw.slice(0, 50)) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const sourceId = String(r.sourceId || "").trim();
    if (!sourceId) continue;
    const rule: ComboRule = { sourceId };
    if (typeof r.include === "string" && r.include.trim()) rule.include = r.include.trim().slice(0, 200);
    if (typeof r.exclude === "string" && r.exclude.trim()) rule.exclude = r.exclude.trim().slice(0, 200);
    if (Array.isArray(r.types)) {
      const types = (r.types as unknown[])
        .map((t) => String(t).toLowerCase() as ProxyType)
        .filter((t) => VALID_TYPES.includes(t));
      if (types.length) rule.types = Array.from(new Set(types));
    }
    rules.push(rule);
  }
  return rules;
}

function sanitizeItems(raw: unknown): ComboItem[] {
  if (!Array.isArray(raw)) return [];
  const items: ComboItem[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const it = item as { sourceId?: unknown; uris?: unknown };
    const sourceId = typeof it.sourceId === "string" ? it.sourceId : "";
    if (!sourceId || !Array.isArray(it.uris)) continue;
    const uris = (it.uris as unknown[])
      .map(String)
      .filter((u) => u.length > 0 && u.length <= MAX_URI_LENGTH);
    if (uris.length) items.push({ sourceId, uris });
  }
  return items;
}

/** 把旧版 KV 中的订阅源、组合、遗留 sub 记录一次性迁入 D1（幂等，可重复调用）。 */
export async function migrateFromKV(env: Env, userId: number): Promise<MigrateResult> {
  const kv = env.LEGACY_KV;
  if (!kv) throw new Error("LEGACY_KV_NOT_BOUND");

  const result: MigrateResult = {
    sources: 0,
    combos: 0,
    legacySubs: 0,
    credentialsSkipped: false,
  };
  const db = env.SUBS;
  const groups: D1PreparedStatement[][] = [];
  const legacyStmts: D1PreparedStatement[] = [];

  /* 订阅源 src:* */
  const sourceKeys = await listAllKeys(kv, "src:");
  for (const key of sourceKeys) {
    const raw = await kv.get(key);
    if (!raw) continue;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!data || typeof data !== "object") continue;
    const id = key.slice("src:".length) || randomId();
    if (!/^[A-Za-z0-9]+$/.test(id)) continue;
    const type = data.type === "online" ? "online" : "local";
    const now = Date.now();
    const rec: SourceRecord = {
      id,
      userId,
      name: String(data.name || "迁移订阅").trim().slice(0, 100) || "迁移订阅",
      type,
      ...(type === "online" && typeof data.url === "string" && data.url.trim()
        ? { url: data.url.trim() }
        : {}),
      nodes: parseNodesFromRaw(data.nodes),
      createdAt: typeof data.createdAt === "number" ? data.createdAt : now,
      updatedAt: typeof data.updatedAt === "number" ? data.updatedAt : now,
      ...(typeof data.lastError === "string" && data.lastError ? { lastError: data.lastError } : {}),
    };
    groups.push(buildSourceStatements(db, rec, userId));
    result.sources++;
  }

  /* 组合订阅 combo:* */
  const comboKeys = await listAllKeys(kv, "combo:");
  for (const key of comboKeys) {
    const raw = await kv.get(key);
    if (!raw) continue;
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!data || typeof data !== "object") continue;
    const id = key.slice("combo:".length) || randomId();
    if (!/^[A-Za-z0-9]+$/.test(id)) continue;
    const now = Date.now();
    const rules = sanitizeRules(data.rules);
    const rec: ComboRecord = {
      id,
      userId,
      name: String(data.name || "迁移组合").trim().slice(0, 100) || "迁移组合",
      items: sanitizeItems(data.items),
      ...(rules.length ? { rules } : {}),
      dedupe: Boolean(data.dedupe),
      enabled: data.enabled !== false,
      nodeCount: 0,
      missingCount: 0,
      createdAt: typeof data.createdAt === "number" ? data.createdAt : now,
      updatedAt: typeof data.updatedAt === "number" ? data.updatedAt : now,
    };
    groups.push(buildComboStatements(db, rec, userId));
    result.combos++;
  }

  /* 旧版 /sub/:id 遗留记录 sub:* */
  const legacyKeys = await listAllKeys(kv, "sub:");
  for (const key of legacyKeys) {
    const raw = await kv.get(key);
    if (!raw) continue;
    let data: SubRecord;
    try {
      data = JSON.parse(raw) as SubRecord;
    } catch {
      continue;
    }
    const id = key.slice("sub:".length) || (typeof data.id === "string" ? data.id : "");
    if (!id || !/^[A-Za-z0-9]+$/.test(id)) continue;
    const nodes = parseNodesFromRaw(data.nodes);
    legacyStmts.push(
      db
        .prepare(
          "INSERT INTO legacy_subs (id, nodes_json, created_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET nodes_json = excluded.nodes_json"
        )
        .bind(id, JSON.stringify(nodes), typeof data.createdAt === "number" ? data.createdAt : Date.now())
    );
    result.legacySubs++;
  }

  /* 旧凭据不覆盖当前登录凭据；告知调用方需要手动沿用或修改密码 */
  const credRaw = await kv.get("auth:credentials");
  result.credentialsSkipped = Boolean(credRaw);

  if (legacyStmts.length > 0) groups.push(legacyStmts);
  if (groups.length > 0) await writeStatementGroups(env, groups, 500);

  if (result.combos > 0) {
    await refreshAffectedComboCounts(env);
  }
  return result;
}
