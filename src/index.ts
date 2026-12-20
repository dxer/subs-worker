import type {
  ComboItem,
  ComboRecord,
  ComboRule,
  ComboSortMode,
  Env,
  ProxyNode,
  ProxyType,
  SourceRecord,
  SourceSummary,
} from "./types";
import { parseContent, parseUri } from "./parse";
import {
  ALLOWED_RULE_FILES,
  buildBase64,
  buildClash,
  buildClashProvider,
  buildSingbox,
  type RulesMirror,
} from "./generate";
import { ensureSchema } from "./db";
import {
  buildSourceStatements,
  cleanupExpired,
  deleteCombo,
  deleteSource,
  exportBackup,
  getCombo,
  getLegacySub,
  getSource,
  getSourcesByIds,
  importBackup,
  listCombos,
  listSources,
  listSourcesFull,
  randomId,
  recordComboAccess,
  refreshAffectedComboCounts,
  resolveComboDetails,
  resolveComboNodes,
  resolveComboWithSources,
  rotateComboId,
  sameNodeUris,
  saveCombo,
  saveSource,
  setComboEnabled,
  setSourceAutoRefresh,
  updateSourceError,
  updateSourceMeta,
  writeStatementGroups,
} from "./store";
import { migrateFromKV } from "./migrate";
import { UI_CSS, UI_HTML, UI_JS } from "./ui/index";
import {
  addSecurityHeaders,
  clearRateLimitD1,
  consumeRateLimitD1,
  fetchRemoteText,
  HttpError,
  MAX_NODES,
  MAX_URI_LENGTH,
  rateLimit,
  readJsonBody,
  validateRemoteUrl,
} from "./security";
import {
  buildSessionCookie,
  clearSessionCookie,
  createInitialUser,
  createSession,
  destroySession,
  getCookie,
  getCredentials,
  hasCredentials,
  SESSION_COOKIE,
  sameOrigin,
  timingSafeEqual,
  updateCredentials,
  verifyCredentials,
  verifySession,
  verifyUserPassword,
  type AuthUser,
} from "./auth";

function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

function isSecure(request: Request): boolean {
  return new URL(request.url).protocol === "https:";
}

function extractBearer(request: Request): string | null {
  const auth = request.headers.get("authorization") || "";
  if (auth.toLowerCase().startsWith("bearer ")) {
    const token = auth.slice(7).trim();
    return token || null;
  }
  return null;
}

async function getAuthUser(request: Request, env: Env): Promise<AuthUser | null> {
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

function buildLinks(origin: string, id: string) {
  return {
    base64: `${origin}/sub/${id}?target=base64`,
    clash: `${origin}/sub/${id}?target=clash`,
    clashProvider: `${origin}/sub/${id}?target=clash-provider`,
    singbox: `${origin}/sub/${id}?target=singbox`,
    singboxNoTun: `${origin}/sub/${id}?target=singbox&tun=0`,
  };
}

function detectTarget(ua: string): "clash" | "singbox" | "base64" {
  const u = ua.toLowerCase();
  if (u.includes("clash") || u.includes("mihomo") || u.includes("stash") || u.includes("karing")) return "clash";
  if (u.includes("sing-box") || u.includes("singbox")) return "singbox";
  return "base64";
}

async function resolveSubNodes(env: Env, id: string): Promise<{ nodes: ProxyNode[]; isCombo: boolean } | null> {
  const combo = await getCombo(env, id);
  if (combo) {
    if (combo.enabled === false) return null;
    if (combo.expiresAt && Date.now() > combo.expiresAt) return null;
    const nodes = await resolveComboNodes(env, combo);
    return { nodes, isCombo: true };
  }
  const legacy = await getLegacySub(env, id);
  return legacy ? { nodes: legacy.nodes, isCombo: false } : null;
}

async function computeEtag(content: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  const bytes = new Uint8Array(digest).subarray(0, 12);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return `"${hex}"`;
}

function parseMirrorParam(raw: string | null): RulesMirror {
  if (raw === "ghfast") return "ghfast";
  if (raw === "self") return "self";
  return "jsdelivr";
}

/** 代理并缓存白名单规则集文件（/rules/:branch/:kind/:file），保障国内域名直达可用。 */
async function serveRuleProxy(
  request: Request,
  branch: string,
  relPath: string,
  ctx?: ExecutionContext
): Promise<Response> {
  if ((branch !== "meta" && branch !== "sing") || !ALLOWED_RULE_FILES.has(relPath)) {
    return new Response("rule not found", { status: 404 });
  }
  const cache = typeof caches !== "undefined" ? (caches as unknown as { default?: Cache }).default : undefined;
  const cacheKey = new Request(request.url, { method: "GET" });
  if (cache) {
    const cached = await cache.match(cacheKey);
    if (cached) return cached;
  }

  const upstreams = [
    `https://testingcf.jsdelivr.net/gh/MetaCubeX/meta-rules-dat@${branch}/geo/${relPath}`,
    `https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/${branch}/geo/${relPath}`,
    `https://ghfast.top/https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/${branch}/geo/${relPath}`,
  ];
  for (const upstream of upstreams) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10_000);
      const res = await fetch(upstream, { signal: controller.signal }).finally(() => clearTimeout(timer));
      if (!res.ok) continue;
      const body = await res.arrayBuffer();
      const resp = new Response(body, {
        status: 200,
        headers: {
          "content-type": "application/octet-stream",
          "cache-control": "public, max-age=86400",
        },
      });
      if (cache) {
        const putTask = cache.put(cacheKey, resp.clone()).catch(() => {});
        if (ctx) ctx.waitUntil(putTask);
        else await putTask;
      }
      return resp;
    } catch {
      /* try next upstream */
    }
  }
  return new Response("failed to fetch rule set", { status: 502 });
}

async function serveSubscription(
  request: Request,
  env: Env,
  id: string,
  suffix?: string,
  ctx?: ExecutionContext
): Promise<Response> {
  const resolved = await resolveSubNodes(env, id);
  if (!resolved || resolved.nodes.length === 0) return new Response("subscription not found", { status: 404 });
  const { nodes, isCombo } = resolved;

  const url = new URL(request.url);
  let target = (suffix || url.searchParams.get("target") || "").toLowerCase();
  if (!target) target = detectTarget(request.headers.get("user-agent") || "");

  let body: string;
  const headers: Record<string, string> = {
    "cache-control": "private, no-cache",
    "profile-update-interval": "24",
  };

  if (target === "clash-provider" || target === "clashprovider" || target === "provider") {
    body = buildClashProvider(nodes);
    headers["content-type"] = "text/yaml; charset=utf-8";
    headers["profile-web-page-url"] = url.origin + "/";
  } else if (target === "clash" || target === "clashmeta" || target === "meta") {
    const rules = url.searchParams.get("rules") === "lite" ? "lite" : "full";
    const mirror = parseMirrorParam(url.searchParams.get("mirror"));
    const groups = url.searchParams.get("groups") === "region" ? "region" : "default";
    const adblock = url.searchParams.get("adblock") === "1";
    body = buildClash(nodes, { rules, mirror, origin: url.origin, groups, adblock });
    headers["content-type"] = "text/yaml; charset=utf-8";
    headers["profile-web-page-url"] = url.origin + "/";
  } else if (target === "singbox" || target === "sing-box" || target === "sb") {
    const tun = url.searchParams.get("tun") !== "0";
    const rules = url.searchParams.get("rules") === "lite" ? "lite" : "full";
    const mirror = parseMirrorParam(url.searchParams.get("mirror"));
    const adblock = url.searchParams.get("adblock") === "1";
    body = buildSingbox(nodes, { tun, rules, mirror, origin: url.origin, adblock });
    headers["content-type"] = "application/json; charset=utf-8";
  } else {
    body = buildBase64(nodes);
    headers["content-type"] = "text/plain; charset=utf-8";
  }

  if (isCombo) {
    const trackTask = recordComboAccess(env, id).catch(() => {});
    if (ctx) ctx.waitUntil(trackTask);
    else await trackTask;
  }

  const etag = await computeEtag(body);
  headers["etag"] = etag;
  const inm = request.headers.get("if-none-match");
  if (inm && inm.split(",").some((t) => t.trim() === etag || t.trim() === `W/${etag}`)) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(body, { headers });
}

function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    "unknown"
  );
}

function sourceSummary(s: SourceSummary | SourceRecord) {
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
  };
}

function sourceDetail(s: SourceRecord) {
  return {
    ...sourceSummary(s),
    nodes: s.nodes,
  };
}

function comboSummary(combo: ComboRecord, origin: string) {
  return {
    id: combo.id,
    name: combo.name,
    enabled: combo.enabled !== false,
    dedupe: Boolean(combo.dedupe),
    rules: combo.rules || [],
    prefixes: combo.prefixes || {},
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

function sanitizePrefixes(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!k || typeof v !== "string") continue;
    const trimmed = v.slice(0, 32);
    if (trimmed.trim()) out[k] = trimmed;
  }
  return Object.keys(out).length ? out : undefined;
}

function sanitizeSortMode(raw: unknown): ComboSortMode {
  if (raw === "region" || raw === "name") return raw;
  return "manual";
}

function sanitizeExpiresAt(raw: unknown): number | undefined {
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

function buildComboRules(rawRules: unknown): ComboRule[] {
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
async function buildComboItems(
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

/** 刷新单个在线订阅源：失败时记录 lastError 并保留旧节点。 */
async function refreshOneOnlineSource(
  env: Env,
  src: SourceRecord,
  syncCombos = true
): Promise<{ ok: boolean; error?: string; source: SourceRecord }> {
  if (src.type !== "online" || !src.url) {
    return { ok: false, error: "仅在线订阅可刷新", source: src };
  }
  try {
    const content = await fetchRemoteText(src.url);
    const nodes = parseContent(content).nodes.slice(0, MAX_NODES);
    if (nodes.length === 0) {
      const msg = "刷新后未解析到节点，已保留原节点";
      src.lastError = msg;
      src.failCount = (src.failCount ?? 0) + 1;
      await updateSourceError(env, src.id, msg, true);
      return { ok: false, error: msg, source: src };
    }
    const changed = !sameNodeUris(src.nodes, nodes);
    const now = Date.now();
    src.nodes = nodes;
    src.updatedAt = now;
    src.lastFetchedAt = now;
    src.lastError = undefined;
    src.failCount = 0;
    if (changed) {
      await saveSource(env, src);
      if (syncCombos) await refreshAffectedComboCounts(env, src.id);
    } else {
      await updateSourceMeta(env, src);
    }
    return { ok: true, source: src };
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : "刷新失败";
    src.lastError = msg;
    src.failCount = (src.failCount ?? 0) + 1;
    await updateSourceError(env, src.id, msg, true);
    return { ok: false, error: msg, source: src };
  }
}

/**
 * 批量刷新在线订阅：并发拉取，所有写库语句合并成少量 batch 执行，
 * 仅在节点实际变化时刷新组合计数；Cron 可开启 respectAutoRefresh 跳过已关闭自动刷新的源。
 */
export async function refreshAllOnlineSources(
  env: Env,
  userId?: number,
  opts: { respectAutoRefresh?: boolean } = {}
): Promise<{ refreshed: number; failed: number; sources: SourceRecord[] }> {
  const all = await listSourcesFull(env, userId);
  const online = all.filter(
    (s) =>
      s.type === "online" &&
      Boolean(s.url) &&
      (!opts.respectAutoRefresh || s.autoRefresh !== false)
  );
  let refreshed = 0;
  let failed = 0;
  let anyChanged = false;
  const updated: SourceRecord[] = [];
  const groups: D1PreparedStatement[][] = [];
  const batchSize = 5;

  for (let i = 0; i < online.length; i += batchSize) {
    const batch = online.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (src) => {
        try {
          const content = await fetchRemoteText(src.url!);
          const nodes = parseContent(content).nodes.slice(0, MAX_NODES);
          if (nodes.length === 0) {
            const msg = "刷新后未解析到节点，已保留原节点";
            src.lastError = msg;
            src.failCount = (src.failCount ?? 0) + 1;
            return { ok: false, error: msg, source: src, changed: false };
          }
          const changed = !sameNodeUris(src.nodes, nodes);
          const now = Date.now();
          src.nodes = nodes;
          src.updatedAt = now;
          src.lastFetchedAt = now;
          src.lastError = undefined;
          src.failCount = 0;
          return { ok: true, source: src, changed };
        } catch (e) {
          const msg = e instanceof HttpError ? e.message : "刷新失败";
          src.lastError = msg;
          src.failCount = (src.failCount ?? 0) + 1;
          return { ok: false, error: msg, source: src, changed: false };
        }
      })
    );

    for (const res of results) {
      if (res.ok) {
        refreshed++;
        if (res.changed) anyChanged = true;
      } else {
        failed++;
      }
      updated.push(res.source);
      const ownerId = res.source.userId ?? 1;
      if (res.ok) {
        if (res.changed) {
          groups.push(buildSourceStatements(env.SUBS, res.source, ownerId));
        } else {
          groups.push([
            env.SUBS.prepare(
              "UPDATE sources SET last_error = NULL, fail_count = 0, last_fetched_at = ?, updated_at = ? WHERE id = ?"
            ).bind(
              res.source.lastFetchedAt ?? Date.now(),
              res.source.updatedAt ?? Date.now(),
              res.source.id
            ),
          ]);
        }
      } else {
        groups.push([
          env.SUBS.prepare(
            "UPDATE sources SET last_error = ?, fail_count = fail_count + 1 WHERE id = ?"
          ).bind(res.source.lastError ?? null, res.source.id),
        ]);
      }
    }
  }

  if (groups.length > 0) await writeStatementGroups(env, groups, 500);
  if (anyChanged) await refreshAffectedComboCounts(env);
  return { refreshed, failed, sources: updated };
}

const USERNAME_MAX = 64;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 200;

async function handleRequest(
  request: Request,
  env: Env,
  ctx?: ExecutionContext
): Promise<Response> {
  const url = new URL(request.url);
  const { pathname, origin } = url;
  const method = request.method.toUpperCase();

  if (method === "GET") {
    if (pathname === "/" || pathname === "/index.html") {
      return new Response(UI_HTML, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
      });
    }
    if (pathname === "/app.css") {
      return new Response(UI_CSS, {
        headers: { "content-type": "text/css; charset=utf-8", "cache-control": "no-cache" },
      });
    }
    if (pathname === "/app.js") {
      return new Response(UI_JS, {
        headers: {
          "content-type": "application/javascript; charset=utf-8",
          "cache-control": "no-cache",
        },
      });
    }
    const ruleMatch = /^\/rules\/(meta|sing)\/((?:geosite|geoip)\/[A-Za-z0-9_!-]+\.(?:mrs|srs))$/.exec(pathname);
    if (ruleMatch) {
      return serveRuleProxy(request, ruleMatch[1], ruleMatch[2], ctx);
    }
  }

  const subMatch = /^\/sub\/([A-Za-z0-9]+)(?:\/([A-Za-z0-9-]+))?$/.exec(pathname);
  if (subMatch && method === "GET") {
    await ensureSchema(env);
    return serveSubscription(request, env, subMatch[1], subMatch[2], ctx);
  }

  if (pathname.startsWith("/api/")) {
    await ensureSchema(env);
    const ip = clientIp(request);

    /* ---------- 初始化状态 ---------- */

    if (pathname === "/api/session") {
      if (method !== "GET") return json({ error: "方法不允许" }, 405);
      const cred = await getCredentials(env);
      const requiresSetupToken = Boolean(env.SETUP_TOKEN);
      const legacyKvBound = Boolean(env.LEGACY_KV);
      if (!cred) {
        return json({ authenticated: false, needsSetup: true, requiresSetupToken, legacyKvBound, user: null });
      }
      const user = await getAuthUser(request, env);
      return json({
        authenticated: Boolean(user),
        needsSetup: false,
        requiresSetupToken: false,
        legacyKvBound,
        user: user?.username ?? null,
      });
    }

    /* ---------- 首次初始化 ---------- */

    if (pathname === "/api/setup") {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      if (!sameOrigin(request, url)) return json({ error: "非法请求来源" }, 403);
      if (!(await consumeRateLimitD1(env.SUBS, `setup:${ip}`, 5, 600))) {
        return json({ error: "初始化尝试过于频繁，请稍后再试" }, 429);
      }
      if (await hasCredentials(env)) return json({ error: "已初始化，请直接登录", needsSetup: false }, 409);

      const body = await readJsonBody(request);
      if (env.SETUP_TOKEN) {
        const provided = String(body.setupToken ?? "");
        if (!timingSafeEqual(provided, env.SETUP_TOKEN)) {
          return json({ error: "初始化口令错误" }, 403);
        }
      }

      const username = String(body.username ?? "").trim();
      const password = String(body.password ?? "");
      if (username.length < 1 || username.length > USERNAME_MAX) {
        return json({ error: `用户名长度需在 1-${USERNAME_MAX} 个字符` }, 400);
      }
      if (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX) {
        return json({ error: `密码长度需在 ${PASSWORD_MIN}-${PASSWORD_MAX} 个字符` }, 400);
      }
      const created = await createInitialUser(env, username, password);
      if (!created) {
        return json({ error: "已初始化，请直接登录", needsSetup: false }, 409);
      }
      await clearRateLimitD1(env.SUBS, `setup:${ip}`);
      const token = await createSession(env, created.id);
      return json({ ok: true, user: created.username, token }, 200, {
        "set-cookie": buildSessionCookie(token, isSecure(request)),
      });
    }

    /* ---------- 登录 / 登出 ---------- */

    if (pathname === "/api/login") {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      if (!sameOrigin(request, url)) return json({ error: "非法请求来源" }, 403);
      if (!(await consumeRateLimitD1(env.SUBS, `login:${ip}`, 10, 300))) {
        return json({ error: "登录尝试过于频繁，请稍后再试" }, 429);
      }
      if (!(await hasCredentials(env))) {
        return json({ error: "尚未设置用户名和密码，请先初始化", needsSetup: true }, 409);
      }
      const body = await readJsonBody(request);
      const username = String(body.username ?? "");
      const password = String(body.password ?? "");
      const authenticated = await verifyCredentials(env, username, password);
      if (!authenticated) {
        return json({ error: "用户名或密码错误" }, 401);
      }
      await clearRateLimitD1(env.SUBS, `login:${ip}`);
      const token = await createSession(env, authenticated.id);
      return json({ ok: true, user: authenticated.username, token }, 200, {
        "set-cookie": buildSessionCookie(token, isSecure(request)),
      });
    }

    if (pathname === "/api/logout") {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      if (!sameOrigin(request, url)) return json({ error: "非法请求来源" }, 403);
      const sid = getCookie(request, SESSION_COOKIE) || extractBearer(request);
      if (sid) await destroySession(env, sid);
      return json({ ok: true }, 200, { "set-cookie": clearSessionCookie(isSecure(request)) });
    }

    /* ---------- 以下接口需要登录 ---------- */

    if (!rateLimit(`api:${ip}`, 120, 60_000)) {
      return json({ error: "请求过于频繁，请稍后再试" }, 429);
    }
    if (method !== "GET" && !sameOrigin(request, url)) {
      return json({ error: "非法请求来源" }, 403);
    }
    const user = await getAuthUser(request, env);
    if (!user) return json({ error: "未登录或会话已过期" }, 401);

    /* ---------- 修改密码 ---------- */

    if (pathname === "/api/password") {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      const cred = await getCredentials(env);
      if (!cred) return json({ error: "尚未初始化" }, 409);
      const body = await readJsonBody(request);
      const oldPassword = String(body.oldPassword ?? "");
      const newPassword = String(body.newPassword ?? "");
      const newUsername = String(body.username ?? cred.username).trim();
      if (!(await verifyUserPassword(cred, oldPassword))) {
        return json({ error: "当前密码错误" }, 401);
      }
      if (newUsername.length < 1 || newUsername.length > USERNAME_MAX) {
        return json({ error: `用户名长度需在 1-${USERNAME_MAX} 个字符` }, 400);
      }
      if (newPassword.length < PASSWORD_MIN || newPassword.length > PASSWORD_MAX) {
        return json({ error: `新密码长度需在 ${PASSWORD_MIN}-${PASSWORD_MAX} 个字符` }, 400);
      }
      await updateCredentials(env, cred.id, newUsername, newPassword);
      const token = await createSession(env, cred.id);
      return json({ ok: true, user: newUsername, token }, 200, {
        "set-cookie": buildSessionCookie(token, isSecure(request)),
      });
    }

    /* ---------- 旧 KV 数据一次性迁移 ---------- */

    if (pathname === "/api/migrate-kv") {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      if (!env.LEGACY_KV) {
        return json({ error: "未绑定 LEGACY_KV，无需迁移" }, 400);
      }
      if (!rateLimit(`migrate:${ip}`, 5, 60_000)) {
        return json({ error: "操作过于频繁，请稍后再试" }, 429);
      }
      const res = await migrateFromKV(env, user.id);
      return json({ ok: true, ...res });
    }

    /* ---------- 订阅源 ---------- */

    if (pathname === "/api/sources") {
      if (method === "GET") {
        const sources = await listSources(env, user.id);
        return json(sources.map(sourceSummary));
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        const name =
          String(body.name || "").trim().slice(0, 100) || `订阅 ${new Date().toLocaleString("zh-CN")}`;
        const type = body.type === "online" ? "online" : "local";

        let nodes: ProxyNode[] = [];
        let sourceUrl: string | undefined;
        if (type === "online") {
          sourceUrl = String(body.url || "").trim();
          if (!sourceUrl) return json({ error: "请输入在线订阅链接" }, 400);
          const content = await fetchRemoteText(sourceUrl);
          nodes = parseContent(content).nodes.slice(0, MAX_NODES);
          if (nodes.length === 0) return json({ error: "该订阅未解析到节点" }, 400);
        } else {
          const text = String(body.text || "");
          if (!text.trim()) return json({ error: "请粘贴节点内容" }, 400);
          nodes = parseContent(text).nodes.slice(0, MAX_NODES);
          if (nodes.length === 0) return json({ error: "未解析到节点，请检查内容" }, 400);
        }

        const now = Date.now();
        const rec: SourceRecord = {
          id: randomId(),
          userId: user.id,
          name,
          type,
          url: sourceUrl,
          nodes,
          createdAt: now,
          updatedAt: now,
          ...(type === "online" ? { lastFetchedAt: now } : {}),
        };
        await saveSource(env, rec);
        return json(sourceDetail(rec));
      }
      return json({ error: "方法不允许" }, 405);
    }

    if (pathname === "/api/sources/refresh-all") {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      if (!rateLimit(`refresh-all:${ip}`, 10, 60_000)) {
        return json({ error: "刷新过于频繁，请稍后再试" }, 429);
      }
      const res = await refreshAllOnlineSources(env, user.id);
      return json({
        refreshed: res.refreshed,
        failed: res.failed,
        sources: res.sources.map(sourceSummary),
      });
    }

    const autoRefreshMatch = /^\/api\/sources\/([A-Za-z0-9]+)\/auto-refresh$/.exec(pathname);
    if (autoRefreshMatch) {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      const body = await readJsonBody(request);
      const enabled = body.autoRefresh !== false;
      const updated = await setSourceAutoRefresh(env, autoRefreshMatch[1], enabled, user.id);
      if (!updated) return json({ error: "订阅不存在" }, 404);
      return json(sourceSummary(updated));
    }

    const refreshMatch = /^\/api\/sources\/([A-Za-z0-9]+)\/refresh$/.exec(pathname);
    if (refreshMatch) {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      if (!rateLimit(`refresh:${ip}`, 20, 60_000)) {
        return json({ error: "刷新过于频繁，请稍后再试" }, 429);
      }
      const src = await getSource(env, refreshMatch[1]);
      if (!src || src.userId !== user.id) return json({ error: "订阅不存在" }, 404);
      if (src.type !== "online" || !src.url) return json({ error: "仅在线订阅可刷新" }, 400);
      const res = await refreshOneOnlineSource(env, src);
      if (!res.ok) return json({ error: res.error || "刷新失败" }, 400);
      return json(sourceDetail(res.source));
    }

    const sourceItemMatch = /^\/api\/sources\/([A-Za-z0-9]+)$/.exec(pathname);
    if (sourceItemMatch) {
      if (method === "GET") {
        const src = await getSource(env, sourceItemMatch[1]);
        if (!src || src.userId !== user.id) return json({ error: "订阅不存在" }, 404);
        return json(sourceDetail(src));
      }
      if (method === "PUT") {
        const src = await getSource(env, sourceItemMatch[1]);
        if (!src || src.userId !== user.id) return json({ error: "订阅不存在" }, 404);
        const body = await readJsonBody(request);
        const type = body.type === "online" ? "online" : "local";
        const name = String(body.name || "").trim().slice(0, 100) || src.name;
        const prevNodes = src.nodes;

        if (type === "online") {
          const sourceUrl = String(body.url || "").trim();
          if (!sourceUrl) return json({ error: "请输入在线订阅链接" }, 400);
          let nodes = src.nodes;
          if (sourceUrl !== src.url || nodes.length === 0) {
            const content = await fetchRemoteText(sourceUrl);
            nodes = parseContent(content).nodes.slice(0, MAX_NODES);
            if (nodes.length === 0) return json({ error: "该订阅未解析到节点" }, 400);
          }
          src.type = "online";
          src.url = sourceUrl;
          src.nodes = nodes;
          src.lastError = undefined;
        } else {
          const text = String(body.text || "");
          if (!text.trim()) return json({ error: "请粘贴节点内容" }, 400);
          const nodes = parseContent(text).nodes.slice(0, MAX_NODES);
          if (nodes.length === 0) return json({ error: "未解析到节点，请检查内容" }, 400);
          src.type = "local";
          src.url = undefined;
          src.nodes = nodes;
          src.lastError = undefined;
        }

        src.name = name;
        src.updatedAt = Date.now();
        const nodesChanged = !sameNodeUris(prevNodes, src.nodes);
        if (nodesChanged) {
          await saveSource(env, src);
          await refreshAffectedComboCounts(env, src.id);
        } else {
          await updateSourceMeta(env, src);
        }
        return json(sourceDetail(src));
      }
      if (method === "DELETE") {
        await deleteSource(env, sourceItemMatch[1], user.id);
        await refreshAffectedComboCounts(env, sourceItemMatch[1]);
        return json({ ok: true });
      }
      return json({ error: "方法不允许" }, 405);
    }

    /* ---------- 组合订阅 ---------- */

    if (pathname === "/api/combos") {
      if (method === "GET") {
        const combos = await listCombos(env, user.id);
        return json(combos.map((c) => comboSummary(c, origin)));
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        const rawItems = Array.isArray(body.items) ? body.items : [];
        const rules = buildComboRules(body.rules);
        const { items, sourceMap } = await buildComboItems(
          env,
          rawItems,
          user.id,
          rules.map((r) => r.sourceId)
        );
        if (items.length === 0 && rules.length === 0) {
          return json({ error: "请至少选择一个节点或添加一条筛选规则" }, 400);
        }

        const name =
          String(body.name || "").trim().slice(0, 100) || `组合订阅 ${new Date().toLocaleString("zh-CN")}`;
        const now = Date.now();
        const rec: ComboRecord = {
          id: randomId(),
          userId: user.id,
          name,
          items,
          rules: rules.length ? rules : undefined,
          dedupe: Boolean(body.dedupe),
          enabled: body.enabled !== false,
          prefixes: sanitizePrefixes(body.prefixes),
          sortMode: sanitizeSortMode(body.sortMode),
          expiresAt: sanitizeExpiresAt(body.expiresAt),
          accessCount: 0,
          createdAt: now,
          updatedAt: now,
        };
        const resolved = rules.some((r) => r.sourceId === "*")
          ? await resolveComboDetails(env, rec)
          : resolveComboWithSources(rec, sourceMap, Array.from(sourceMap.values()));
        if (resolved.nodes.length > MAX_NODES) {
          return json({ error: `节点数量超过上限（${MAX_NODES}）` }, 400);
        }
        rec.nodeCount = resolved.nodes.length;
        rec.missingCount = resolved.missingCount;
        await saveCombo(env, rec);
        return json(comboSummary(rec, origin));
      }
      return json({ error: "方法不允许" }, 405);
    }

    const comboActionMatch = /^\/api\/combos\/([A-Za-z0-9]+)\/(toggle|rotate)$/.exec(pathname);
    if (comboActionMatch) {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      const [, comboId, action] = comboActionMatch;
      if (action === "toggle") {
        const body = await readJsonBody(request);
        const enabled = typeof body.enabled === "boolean" ? body.enabled : undefined;
        const rec = await setComboEnabled(env, comboId, enabled, user.id);
        if (!rec) return json({ error: "组合订阅不存在" }, 404);
        return json(comboSummary(rec, origin));
      }
      const rotated = await rotateComboId(env, comboId, user.id);
      if (!rotated) return json({ error: "组合订阅不存在" }, 404);
      return json(comboSummary(rotated, origin));
    }

    const comboItemMatch = /^\/api\/combos\/([A-Za-z0-9]+)$/.exec(pathname);
    if (comboItemMatch) {
      if (method === "PUT") {
        const rec = await getCombo(env, comboItemMatch[1]);
        if (!rec || rec.userId !== user.id) return json({ error: "组合订阅不存在" }, 404);
        const body = await readJsonBody(request);
        const rawItems = Array.isArray(body.items) ? body.items : [];
        const rules = buildComboRules(body.rules);
        const { items, sourceMap } = await buildComboItems(
          env,
          rawItems,
          user.id,
          rules.map((r) => r.sourceId)
        );
        if (items.length === 0 && rules.length === 0) {
          return json({ error: "请至少选择一个节点或添加一条筛选规则" }, 400);
        }

        rec.name = String(body.name || "").trim().slice(0, 100) || rec.name;
        rec.items = items;
        rec.rules = rules.length ? rules : undefined;
        rec.dedupe = Boolean(body.dedupe);
        if ("prefixes" in body) rec.prefixes = sanitizePrefixes(body.prefixes);
        if ("sortMode" in body) rec.sortMode = sanitizeSortMode(body.sortMode);
        if ("expiresAt" in body) rec.expiresAt = sanitizeExpiresAt(body.expiresAt);
        if (typeof body.enabled === "boolean") rec.enabled = body.enabled;
        rec.updatedAt = Date.now();

        const resolved = rules.some((r) => r.sourceId === "*")
          ? await resolveComboDetails(env, rec)
          : resolveComboWithSources(rec, sourceMap, Array.from(sourceMap.values()));
        if (resolved.nodes.length > MAX_NODES) {
          return json({ error: `节点数量超过上限（${MAX_NODES}）` }, 400);
        }
        rec.nodeCount = resolved.nodes.length;
        rec.missingCount = resolved.missingCount;
        await saveCombo(env, rec);
        return json(comboSummary(rec, origin));
      }
      if (method === "DELETE") {
        await deleteCombo(env, comboItemMatch[1], user.id);
        return json({ ok: true });
      }
      return json({ error: "方法不允许" }, 405);
    }

    /* ---------- 备份导出 / 导入 ---------- */

    if (pathname === "/api/backup") {
      if (method === "GET") {
        const payload = await exportBackup(env, user.id);
        const stamp = new Date(payload.exportedAt).toISOString().slice(0, 10);
        return json(payload, 200, {
          "content-disposition": `attachment; filename="subs-backup-${stamp}.json"`,
        });
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        const mode = body.mode === "replace" ? "replace" : "merge";
        const data = (body.data && typeof body.data === "object" ? body.data : body) as {
          sources?: unknown;
          combos?: unknown;
        };
        if (!Array.isArray(data.sources) || !Array.isArray(data.combos)) {
          return json({ error: "备份格式无效：缺少 sources 或 combos 数组" }, 400);
        }

        const sources: SourceRecord[] = [];
        const seenSourceIds = new Set<string>();
        for (const raw of data.sources.slice(0, 500)) {
          if (!raw || typeof raw !== "object") continue;
          const r = raw as Record<string, unknown>;
          const id = typeof r.id === "string" && /^[A-Za-z0-9]+$/.test(r.id) ? r.id : randomId();
          if (seenSourceIds.has(id)) continue;
          seenSourceIds.add(id);

          const type = r.type === "online" ? "online" : "local";
          let cleanUrl: string | undefined;
          if (type === "online" && typeof r.url === "string" && r.url.trim()) {
            cleanUrl = validateRemoteUrl(r.url.trim()).toString();
          }

          const rawNodes = Array.isArray(r.nodes) ? r.nodes : [];
          const nodes: ProxyNode[] = [];
          const seenUris = new Set<string>();
          for (const rn of rawNodes.slice(0, MAX_NODES)) {
            const uri =
              rn && typeof rn === "object" && typeof (rn as Record<string, unknown>).uri === "string"
                ? String((rn as Record<string, unknown>).uri)
                : "";
            if (!uri || uri.length > MAX_URI_LENGTH || seenUris.has(uri)) continue;
            try {
              const parsed = parseUri(uri);
              if (parsed) {
                seenUris.add(parsed.uri);
                nodes.push(parsed);
              }
            } catch {
              /* skip invalid node */
            }
          }

          sources.push({
            id,
            name: String(r.name || "导入订阅").trim().slice(0, 100) || "导入订阅",
            type,
            url: cleanUrl,
            nodes,
            autoRefresh: r.autoRefresh !== false,
            failCount: 0,
            createdAt: typeof r.createdAt === "number" ? r.createdAt : Date.now(),
            updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : Date.now(),
          });
        }

        const combos: ComboRecord[] = [];
        const seenComboIds = new Set<string>();
        for (const raw of data.combos.slice(0, 500)) {
          if (!raw || typeof raw !== "object") continue;
          const r = raw as Record<string, unknown>;
          const id = typeof r.id === "string" && /^[A-Za-z0-9]+$/.test(r.id) ? r.id : randomId();
          if (seenComboIds.has(id)) continue;
          seenComboIds.add(id);

          const rawItems = Array.isArray(r.items) ? r.items : [];
          const items: ComboItem[] = [];
          const globalSeen = new Set<string>();
          for (const it of rawItems) {
            if (!it || typeof it !== "object") continue;
            const obj = it as Record<string, unknown>;
            const sourceId = typeof obj.sourceId === "string" ? obj.sourceId : "";
            if (!sourceId || !Array.isArray(obj.uris)) continue;
            const uris = obj.uris
              .map(String)
              .filter((u) => u.length > 0 && u.length <= MAX_URI_LENGTH);
            if (uris.length === 0) continue;
            for (const u of uris) globalSeen.add(u);
            items.push({ sourceId, uris });
          }

          const rules = buildComboRules(r.rules);
          combos.push({
            id,
            name: String(r.name || "导入组合").trim().slice(0, 100) || "导入组合",
            items,
            rules: rules.length ? rules : undefined,
            dedupe: Boolean(r.dedupe),
            enabled: r.enabled !== false,
            prefixes: sanitizePrefixes(r.prefixes),
            sortMode: sanitizeSortMode(r.sortMode),
            expiresAt: sanitizeExpiresAt(r.expiresAt),
            nodeCount: globalSeen.size,
            createdAt: typeof r.createdAt === "number" ? r.createdAt : Date.now(),
            updatedAt: typeof r.updatedAt === "number" ? r.updatedAt : Date.now(),
          });
        }

        const res = await importBackup(env, user.id, sources, combos, mode);
        await refreshAffectedComboCounts(env);
        return json({ ok: true, ...res });
      }
      return json({ error: "方法不允许" }, 405);
    }

    /* ---------- 解析预览 ---------- */

    if (pathname === "/api/parse") {
      if (method !== "POST") return json({ error: "方法不允许" }, 405);
      if (!rateLimit(`parse:${ip}`, 30, 60_000)) {
        return json({ error: "解析请求过于频繁，请稍后再试" }, 429);
      }
      const body = await readJsonBody(request);
      const inputUrl = typeof body.url === "string" ? body.url.trim() : "";
      const inputText = typeof body.text === "string" ? body.text : "";
      let content = "";
      if (inputUrl) content = await fetchRemoteText(inputUrl);
      else if (inputText.trim()) content = inputText;
      else return json({ error: "请输入订阅链接或粘贴内容" }, 400);
      const { nodes, errors } = parseContent(content);
      return json({
        nodes: nodes.slice(0, MAX_NODES),
        errors: errors.slice(0, 20),
        truncated: nodes.length > MAX_NODES,
      });
    }

    return json({ error: "接口不存在" }, 404);
  }

  return new Response("Not Found", { status: 404 });
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    let res: Response;
    try {
      res = await handleRequest(request, env, ctx);
    } catch (e) {
      if (e instanceof HttpError) {
        res = json({ error: e.message }, e.status);
      } else {
        console.error("Unhandled error:", e);
        res = json({ error: "服务器内部错误" }, 500);
      }
    }

    const headers = new Headers(res.headers);
    addSecurityHeaders(headers);
    return new Response(res.body, { status: res.status, headers });
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      (async () => {
        await ensureSchema(env);
        await Promise.all([
          refreshAllOnlineSources(env, undefined, { respectAutoRefresh: true }),
          cleanupExpired(env),
        ]);
      })()
    );
  },
};
