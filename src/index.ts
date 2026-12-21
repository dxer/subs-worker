import type { ComboItem, ComboRecord, Env, ProxyNode, SourceRecord } from "./types";
import { parseContent, parseUri } from "./parse";
import { sanitizeCustomRules, sanitizeRenameRules } from "./node-transforms";
import { ensureSchema } from "./db";
import {
  cleanupExpired,
  deleteCombo,
  deleteSource,
  exportBackup,
  getCombo,
  getSource,
  importBackup,
  listComboAccessLogs,
  listCombos,
  listSources,
  randomId,
  refreshAffectedComboCounts,
  resolveComboDetails,
  resolveComboWithSources,
  rotateComboId,
  sameNodeUris,
  saveCombo,
  saveSource,
  setComboEnabled,
  setSourceAutoRefresh,
  updateSourceMeta,
} from "./store";
import { UI_CSS, UI_HTML, UI_JS } from "./ui/index";
import {
  addSecurityHeaders,
  clearRateLimitD1,
  consumeRateLimitD1,
  fetchRemoteSubscription,
  fetchRemoteText,
  HttpError,
  MAX_NODES,
  MAX_URI_LENGTH,
  rateLimit,
  readJsonBody,
  sanitizeHeaderValue,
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
  verifyUserPassword,
} from "./auth";
import {
  buildComboItems,
  buildComboRules,
  clientIp,
  comboSummary,
  extractBearer,
  getAuthUser,
  isSecure,
  json,
  sanitizeExpiresAt,
  sanitizePrefixes,
  sanitizeSortMode,
  sourceDetail,
  sourceSummary,
} from "./routes/http";
import { serveRuleProxy, serveSubscription } from "./routes/sub";
import { refreshAllOnlineSources, refreshOneOnlineSource } from "./routes/refresh";

export { refreshAllOnlineSources };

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
      if (!cred) {
        return json({ authenticated: false, needsSetup: true, requiresSetupToken, user: null });
      }
      const user = await getAuthUser(request, env);
      return json({
        authenticated: Boolean(user),
        needsSetup: false,
        requiresSetupToken: false,
        user: user?.username ?? null,
      });
    }

    /* ---------- 首次初始化（单用户） ---------- */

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
        let userinfo: string | undefined;
        if (type === "online") {
          sourceUrl = String(body.url || "").trim();
          if (!sourceUrl) return json({ error: "请输入在线订阅链接" }, 400);
          const fetched = await fetchRemoteSubscription(sourceUrl);
          userinfo = fetched.userinfo;
          nodes = parseContent(fetched.text).nodes.slice(0, MAX_NODES);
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
          ...(userinfo ? { userinfo } : {}),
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
            const fetched = await fetchRemoteSubscription(sourceUrl);
            if (fetched.userinfo) src.userinfo = fetched.userinfo;
            nodes = parseContent(fetched.text).nodes.slice(0, MAX_NODES);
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
          renameRules: sanitizeRenameRules(body.renameRules),
          filterInfoNodes: Boolean(body.filterInfoNodes),
          customRules: sanitizeCustomRules(body.customRules),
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

    const comboLogsMatch = /^\/api\/combos\/([A-Za-z0-9]+)\/logs$/.exec(pathname);
    if (comboLogsMatch) {
      if (method !== "GET") return json({ error: "方法不允许" }, 405);
      const combo = await getCombo(env, comboLogsMatch[1]);
      if (!combo || combo.userId !== user.id) return json({ error: "组合订阅不存在" }, 404);
      const logs = await listComboAccessLogs(env, combo.id, 30);
      return json(logs);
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
        if ("renameRules" in body) rec.renameRules = sanitizeRenameRules(body.renameRules);
        if ("filterInfoNodes" in body) rec.filterInfoNodes = Boolean(body.filterInfoNodes);
        if ("customRules" in body) rec.customRules = sanitizeCustomRules(body.customRules);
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
            userinfo:
              typeof r.userinfo === "string" && /^[A-Za-z0-9_=;.\s-]+$/.test(r.userinfo)
                ? sanitizeHeaderValue(r.userinfo, 256)
                : undefined,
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
            renameRules: sanitizeRenameRules(r.renameRules),
            filterInfoNodes: Boolean(r.filterInfoNodes),
            customRules: sanitizeCustomRules(r.customRules),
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
