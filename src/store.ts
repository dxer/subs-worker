import type {
  BackupPayload,
  ComboRecord,
  ComboRule,
  Env,
  ProxyNode,
  SourceRecord,
  SubRecord,
} from "./types";

const SOURCE_PREFIX = "src:";
const COMBO_PREFIX = "combo:";
const LEGACY_PREFIX = "sub:";
const IDX_SOURCES = "idx:sources";
const IDX_COMBOS = "idx:combos";

export function randomId(byteLen = 12): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/* ----------------------------- ID 索引 ----------------------------- */

/**
 * 读取索引；返回 null 表示索引从未初始化（区分于已初始化但为空的 []），
 * 避免删除全部项后回退到有缓存的 KV list() 导致已删项“复活”。
 */
async function readIdsRaw(env: Env, key: string): Promise<string[] | null> {
  const raw = await env.SUBS.get(key);
  if (raw === null) return null;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

async function writeIds(env: Env, key: string, ids: string[]): Promise<void> {
  const uniq = Array.from(new Set(ids));
  await env.SUBS.put(key, JSON.stringify(uniq));
}

async function ensureIds(env: Env, indexKey: string, prefix: string): Promise<string[]> {
  const existing = await readIdsRaw(env, indexKey);
  if (existing !== null) return existing;
  // 兼容旧数据：仅在索引键从未创建（null）时用 list 初始化一次，空数组也落盘。
  const listing = await env.SUBS.list({ prefix });
  const ids = listing.keys.map((k) => k.name.slice(prefix.length));
  await writeIds(env, indexKey, ids);
  return ids;
}

export async function addSourceId(env: Env, id: string): Promise<void> {
  const ids = await ensureIds(env, IDX_SOURCES, SOURCE_PREFIX);
  if (!ids.includes(id)) {
    await writeIds(env, IDX_SOURCES, [id, ...ids]);
  }
}

export async function removeSourceId(env: Env, id: string): Promise<void> {
  const ids = await ensureIds(env, IDX_SOURCES, SOURCE_PREFIX);
  const next = ids.filter((x) => x !== id);
  if (next.length !== ids.length) await writeIds(env, IDX_SOURCES, next);
}

export async function addComboId(env: Env, id: string): Promise<void> {
  const ids = await ensureIds(env, IDX_COMBOS, COMBO_PREFIX);
  if (!ids.includes(id)) {
    await writeIds(env, IDX_COMBOS, [id, ...ids]);
  }
}

export async function removeComboId(env: Env, id: string): Promise<void> {
  const ids = await ensureIds(env, IDX_COMBOS, COMBO_PREFIX);
  const next = ids.filter((x) => x !== id);
  if (next.length !== ids.length) await writeIds(env, IDX_COMBOS, next);
}

/* ----------------------------- 订阅源 ----------------------------- */

export async function saveSource(env: Env, rec: SourceRecord): Promise<void> {
  await env.SUBS.put(SOURCE_PREFIX + rec.id, JSON.stringify(rec));
}

export async function getSource(env: Env, id: string): Promise<SourceRecord | null> {
  const raw = await env.SUBS.get(SOURCE_PREFIX + id);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SourceRecord;
  } catch {
    return null;
  }
}

export async function listSources(env: Env): Promise<SourceRecord[]> {
  const ids = await ensureIds(env, IDX_SOURCES, SOURCE_PREFIX);
  if (ids.length === 0) return [];
  const records = await Promise.all(ids.map((id) => getSource(env, id)));
  // 不在读取时回写索引，防止 KV 最终一致性把刚创建尚未可读的 ID 误删
  const list = records.filter((r): r is SourceRecord => r !== null);
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteSource(env: Env, id: string): Promise<void> {
  await env.SUBS.delete(SOURCE_PREFIX + id);
}

/* ----------------------------- 组合订阅 ----------------------------- */

export async function saveCombo(env: Env, rec: ComboRecord): Promise<void> {
  await env.SUBS.put(COMBO_PREFIX + rec.id, JSON.stringify(rec));
}

export async function getCombo(env: Env, id: string): Promise<ComboRecord | null> {
  const raw = await env.SUBS.get(COMBO_PREFIX + id);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as ComboRecord;
  } catch {
    return null;
  }
}

export async function listCombos(env: Env): Promise<ComboRecord[]> {
  const ids = await ensureIds(env, IDX_COMBOS, COMBO_PREFIX);
  if (ids.length === 0) return [];
  const records = await Promise.all(ids.map((id) => getCombo(env, id)));
  const list = records.filter((r): r is ComboRecord => r !== null);
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteCombo(env: Env, id: string): Promise<void> {
  await env.SUBS.delete(COMBO_PREFIX + id);
}

export async function rotateComboId(env: Env, oldId: string): Promise<ComboRecord | null> {
  const old = await getCombo(env, oldId);
  if (!old) return null;
  const newId = randomId();
  const next: ComboRecord = { ...old, id: newId, updatedAt: Date.now() };
  await saveCombo(env, next);
  const ids = await ensureIds(env, IDX_COMBOS, COMBO_PREFIX);
  const replaced = ids.map((x) => (x === oldId ? newId : x));
  if (!replaced.includes(newId)) replaced.unshift(newId);
  await writeIds(env, IDX_COMBOS, replaced);
  await deleteCombo(env, oldId);
  return next;
}

export interface ResolvedCombo {
  nodes: ProxyNode[];
  missingCount: number;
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

/** 并行读取所需订阅源并解析组合节点（手动选择 + 动态规则 + 可选去重）。 */
export async function resolveComboDetails(env: Env, combo: ComboRecord): Promise<ResolvedCombo> {
  const rules = combo.rules || [];
  const needAll = rules.some((r) => r.sourceId === "*");
  const sourceMap = new Map<string, SourceRecord>();
  let allSources: SourceRecord[] = [];

  if (needAll) {
    allSources = await listSources(env);
    for (const s of allSources) sourceMap.set(s.id, s);
  } else {
    const idSet = new Set<string>();
    for (const it of combo.items) if (it.sourceId) idSet.add(it.sourceId);
    for (const r of rules) if (r.sourceId && r.sourceId !== "*") idSet.add(r.sourceId);
    const uniqueIds = Array.from(idSet);
    const fetched = await Promise.all(uniqueIds.map((id) => getSource(env, id)));
    for (let i = 0; i < uniqueIds.length; i++) {
      const src = fetched[i];
      if (src) sourceMap.set(uniqueIds[i], src);
    }
    allSources = Array.from(sourceMap.values());
  }

  const out: ProxyNode[] = [];
  const seenUri = new Set<string>();
  const seenEndpoint = new Set<string>();
  const dedupeEndpoint = Boolean(combo.dedupe);
  let missingCount = 0;

  const pushNode = (node: ProxyNode) => {
    if (seenUri.has(node.uri)) return;
    if (dedupeEndpoint) {
      const ep = `${node.type}|${node.server.toLowerCase()}|${node.port}`;
      if (seenEndpoint.has(ep)) return;
      seenEndpoint.add(ep);
    }
    seenUri.add(node.uri);
    out.push(node);
  };

  for (const item of combo.items) {
    const source = sourceMap.get(item.sourceId);
    if (!source) {
      missingCount += item.uris.length;
      continue;
    }
    const byUri = new Map<string, ProxyNode>();
    for (const node of source.nodes) {
      if (!byUri.has(node.uri)) byUri.set(node.uri, node);
    }
    for (const uri of item.uris) {
      const node = byUri.get(uri);
      if (!node) missingCount++;
      else pushNode(node);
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
      for (const node of matchRuleNodes(src.nodes, rule)) {
        pushNode(node);
      }
    }
  }

  return { nodes: out, missingCount };
}

export async function resolveComboNodes(env: Env, combo: ComboRecord): Promise<ProxyNode[]> {
  const { nodes } = await resolveComboDetails(env, combo);
  return nodes;
}

/** 当订阅源变更或删除时，同步受影响组合的缓存 nodeCount 与 missingCount。 */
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
  await Promise.all(
    affected.map(async (c) => {
      const { nodes, missingCount } = await resolveComboDetails(env, c);
      if (c.nodeCount !== nodes.length || c.missingCount !== missingCount) {
        c.nodeCount = nodes.length;
        c.missingCount = missingCount;
        await saveCombo(env, c);
      }
    })
  );
}

/* ----------------------------- 备份导出 / 导入 ----------------------------- */

export async function exportBackup(env: Env): Promise<BackupPayload> {
  const [sources, combos] = await Promise.all([listSources(env), listCombos(env)]);
  return {
    version: 1,
    exportedAt: Date.now(),
    sources,
    combos,
  };
}

export async function importBackup(
  env: Env,
  sources: SourceRecord[],
  combos: ComboRecord[],
  mode: "merge" | "replace"
): Promise<{ sourcesCount: number; combosCount: number }> {
  if (mode === "replace") {
    const [oldSources, oldCombos] = await Promise.all([listSources(env), listCombos(env)]);
    const newSourceIds = new Set(sources.map((s) => s.id));
    const newComboIds = new Set(combos.map((c) => c.id));
    await Promise.all([
      ...oldSources.filter((s) => !newSourceIds.has(s.id)).map((s) => deleteSource(env, s.id)),
      ...oldCombos.filter((c) => !newComboIds.has(c.id)).map((c) => deleteCombo(env, c.id)),
    ]);
  }

  await Promise.all([
    ...sources.map((s) => saveSource(env, s)),
    ...combos.map((c) => saveCombo(env, c)),
  ]);

  if (mode === "replace") {
    await Promise.all([
      writeIds(env, IDX_SOURCES, sources.map((s) => s.id)),
      writeIds(env, IDX_COMBOS, combos.map((c) => c.id)),
    ]);
  } else {
    const [curSrcIds, curComboIds] = await Promise.all([
      ensureIds(env, IDX_SOURCES, SOURCE_PREFIX),
      ensureIds(env, IDX_COMBOS, COMBO_PREFIX),
    ]);
    await Promise.all([
      writeIds(env, IDX_SOURCES, [...sources.map((s) => s.id), ...curSrcIds]),
      writeIds(env, IDX_COMBOS, [...combos.map((c) => c.id), ...curComboIds]),
    ]);
  }

  return { sourcesCount: sources.length, combosCount: combos.length };
}

/* ----------------------------- 兼容旧版 /sub 链接 ----------------------------- */

export async function getLegacySub(env: Env, id: string): Promise<SubRecord | null> {
  const raw = await env.SUBS.get(LEGACY_PREFIX + id);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as SubRecord;
  } catch {
    return null;
  }
}
