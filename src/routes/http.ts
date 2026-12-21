import type {
  ComboItem,
  ComboRecord,
  ComboRule,
  ComboSortMode,
  Env,
  ProxyType,
  SourceRecord,
  SourceSummary,
} from "../types";
import { getSourcesByIds } from "../store";
import { MAX_URI_LENGTH } from "../security";
import { getCookie, SESSION_COOKIE, verifySession, type AuthUser } from "../auth";

export function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

export function isSecure(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

export function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    "unknown"
  );
}

export function extractBearer(request: Request): string | null {
  const auth = request.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    return token || null;
  }
  return null;
}

export async function getAuthUser(request: Request, env: Env): Promise<AuthUser | null> {
  const cookie = getCookie(request, SESSION_COOKIE);
  if (cookie) {
    const user = await verifySession(env, cookie);
    if (user) return user;
  }
  // Bearer 使用登录签发的会话令牌，避免每次请求重复跑 100k 次 PBKDF2
  const bearer = extractBearer(request);
  if (bearer) {
    const user = await verifySession(env, bearer);
    if (user) return user;
  }
  return null;
}

export function buildLinks(origin: string, id: string) {
  return {
    base64: `${origin}/sub/${id}?target=base64`,
    clash: `${origin}/sub/${id}?target=clash`,
    clashProvider: `${origin}/sub/${id}?target=clash-provider`,
    singbox: `${origin}/sub/${id}?target=singbox`,
    singboxNoTun: `${origin}/sub/${id}?target=singbox&tun=0`,
    singboxOutbounds: `${origin}/sub/${id}?target=singbox-outbounds`,
  };
}

export function sourceSummary(s: SourceSummary | SourceRecord) {
  return {
    id: s.id,
    name: s.name,
    type: s.type,
    url: s.url ?? null,
    nodeCount: "nodes" in s && Array.isArray(s.nodes) ? s.nodes.length : (s as SourceSummary).nodeCount,
    createdAt: s.createdAt,
    updatedAt: s.updatedAt,
    lastFetchedAt: s.lastFetchedAt ?? null,
    lastError: s.lastError ?? null,
    autoRefresh: s.autoRefresh !== false,
    failCount: s.failCount ?? 0,
    userinfo: s.userinfo ?? null,
  };
}

export function sourceDetail(s: SourceRecord) {
  return {
    ...sourceSummary(s),
    nodes: s.nodes,
  };
}

export function comboSummary(combo: ComboRecord, origin: string) {
  return {
    id: combo.id,
    name: combo.name,
    enabled: combo.enabled !== false,
    dedupe: Boolean(combo.dedupe),
    rules: combo.rules || [],
    prefixes: combo.prefixes || {},
    renameRules: combo.renameRules || [],
    filterInfoNodes: Boolean(combo.filterInfoNodes),
    customRules: combo.customRules || "",
    sortMode: combo.sortMode || "manual",
    accessCount: combo.accessCount ?? 0,
    lastAccessedAt: combo.lastAccessedAt ?? null,
    expiresAt: combo.expiresAt ?? null,
    createdAt: combo.createdAt,
    updatedAt: combo.updatedAt,
    nodeCount: combo.nodeCount ?? 0,
    missingCount: combo.missingCount ?? 0,
    items: combo.items,
    links: buildLinks(origin, combo.id),
  };
}

export function sanitizePrefixes(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!k || typeof v !== "string") continue;
    const trimmed = v.slice(0, 32);
    if (trimmed.trim()) out[k] = trimmed;
  }
  return Object.keys(out).length ? out : undefined;
}

export function sanitizeSortMode(raw: unknown): ComboSortMode {
  if (raw === "region" || raw === "name") return raw;
  return "manual";
}

export function sanitizeExpiresAt(raw: unknown): number | undefined {
  if (raw === null || raw === undefined || raw === "") return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round(n);
}

const VALID_PROXY_TYPES = new Set<ProxyType>([
  "vmess",
  "vless",
  "trojan",
  "ss",
  "hysteria2",
  "tuic",
  "anytls",
  "trusttunnel",
  "snell",
]);

export function buildComboRules(rawRules: unknown): ComboRule[] {
  if (!Array.isArray(rawRules)) return [];
  const rules: ComboRule[] = [];
  for (const raw of rawRules.slice(0, 50)) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    const sourceId = String(r.sourceId || "").trim();
    if (!sourceId) continue;
    const include = typeof r.include === "string" ? r.include.trim().slice(0, 200) : "";
    const exclude = typeof r.exclude === "string" ? r.exclude.trim().slice(0, 200) : "";
    const types = Array.isArray(r.types)
      ? (r.types as unknown[])
          .map((t) => String(t).toLowerCase() as ProxyType)
          .filter((t) => VALID_PROXY_TYPES.has(t))
      : [];
    rules.push({
      sourceId,
      ...(include ? { include } : {}),
      ...(exclude ? { exclude } : {}),
      ...(types.length ? { types: Array.from(new Set(types)) } : {}),
    });
  }
  return rules;
}

/** 校验并规范化组合选择项：只保留订阅源里真实存在的节点 uri，同时返回 sourceMap 避免后续二次查库。 */
export async function buildComboItems(
  env: Env,
  rawItems: unknown[],
  userId: number,
  extraSourceIds: string[] = []
): Promise<{ items: ComboItem[]; total: number; sourceMap: Map<string, SourceRecord> }> {
  const parsed: { sourceId: string; uris: string[] }[] = [];
  const sourceIds = new Set<string>(extraSourceIds.filter((id) => id && id !== "*"));
  for (const raw of rawItems) {
    const it = raw as { sourceId?: unknown; uris?: unknown };
    const sourceId = String(it.sourceId || "");
    if (!sourceId) continue;
    const uris = Array.isArray(it.uris)
      ? (it.uris as unknown[]).map(String).filter((u) => u.length > 0 && u.length <= MAX_URI_LENGTH)
      : [];
    if (uris.length === 0) continue;
    parsed.push({ sourceId, uris });
    sourceIds.add(sourceId);
  }

  const fetched = await getSourcesByIds(env, Array.from(sourceIds), userId);
  const sourceMap = new Map<string, SourceRecord>();
  for (const src of fetched) sourceMap.set(src.id, src);

  const items: ComboItem[] = [];
  const globalSeen = new Set<string>();
  for (const p of parsed) {
    const src = sourceMap.get(p.sourceId);
    if (!src) continue;
    const existing = new Set(src.nodes.map((n) => n.uri));
    const localSeen = new Set<string>();
    const selected: string[] = [];
    for (const u of p.uris) {
      if (existing.has(u) && !localSeen.has(u)) {
        localSeen.add(u);
        selected.push(u);
        globalSeen.add(u);
      }
    }
    if (selected.length > 0) items.push({ sourceId: p.sourceId, uris: selected });
  }
  return { items, total: globalSeen.size, sourceMap };
}
