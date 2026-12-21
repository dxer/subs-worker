import type { ComboRecord, Env, ProxyNode } from "../types";
import { b64encode } from "../parse";
import {
  ALLOWED_RULE_FILES,
  buildBase64,
  buildClash,
  buildClashProvider,
  buildSingbox,
  buildSingboxOutbounds,
  type RulesMirror,
} from "../generate";
import { buildContentDisposition, parseCustomRules } from "../node-transforms";
import { getCombo, recordComboAccess, resolveComboDetails } from "../store";
import { sanitizeHeaderValue } from "../security";
import { clientIp } from "./http";

export function detectTarget(ua: string): "clash" | "singbox" | "base64" {
  const u = ua.toLowerCase();
  if (u.includes("clash") || u.includes("mihomo") || u.includes("stash") || u.includes("karing")) return "clash";
  if (u.includes("sing-box") || u.includes("singbox")) return "singbox";
  return "base64";
}

function parseMirrorParam(raw: string | null): RulesMirror {
  if (raw === "ghfast") return "ghfast";
  if (raw === "self") return "self";
  return "jsdelivr";
}

async function computeEtag(content: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content));
  const bytes = new Uint8Array(digest).subarray(0, 12);
  let hex = "";
  for (const b of bytes) hex += b.toString(16).padStart(2, "0");
  return `"${hex}"`;
}

async function resolveSubNodes(
  env: Env,
  id: string
): Promise<{ combo: ComboRecord; nodes: ProxyNode[]; userinfo?: string } | null> {
  const combo = await getCombo(env, id);
  if (!combo) return null;
  if (combo.enabled === false) return null;
  if (combo.expiresAt && Date.now() > combo.expiresAt) return null;
  const resolved = await resolveComboDetails(env, combo);
  return { combo, nodes: resolved.nodes, userinfo: resolved.userinfo };
}

/** 代理并缓存白名单规则集文件（/rules/:branch/:kind/:file），保障国内域名直达可用。 */
export async function serveRuleProxy(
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

export async function serveSubscription(
  request: Request,
  env: Env,
  id: string,
  suffix?: string,
  ctx?: ExecutionContext
): Promise<Response> {
  const resolved = await resolveSubNodes(env, id);
  if (!resolved || resolved.nodes.length === 0) return new Response("subscription not found", { status: 404 });
  const { combo, nodes, userinfo } = resolved;

  const url = new URL(request.url);
  const ua = request.headers.get("user-agent") || "";
  let target = (suffix || url.searchParams.get("target") || "").toLowerCase();
  if (!target) target = detectTarget(ua);

  let body: string;
  let ext: "yaml" | "json" | "txt" = "txt";
  const customRules = parseCustomRules(combo.customRules);
  const safeTitle = sanitizeHeaderValue(combo.name, 100) || "subscription";
  const headers: Record<string, string> = {
    "cache-control": "private, no-cache",
    "profile-update-interval": "24",
    "profile-title": `base64:${b64encode(safeTitle)}`,
  };
  if (userinfo && /^[A-Za-z0-9_=;.\s-]+$/.test(userinfo)) {
    headers["subscription-userinfo"] = sanitizeHeaderValue(userinfo, 256)!;
  }

  let logTarget = target;
  if (target === "clash-provider" || target === "clashprovider" || target === "provider") {
    body = buildClashProvider(nodes);
    headers["content-type"] = "text/yaml; charset=utf-8";
    headers["profile-web-page-url"] = url.origin + "/";
    ext = "yaml";
    logTarget = "clash-provider";
  } else if (target === "clash" || target === "clashmeta" || target === "meta") {
    const rules = url.searchParams.get("rules") === "lite" ? "lite" : "full";
    const mirror = parseMirrorParam(url.searchParams.get("mirror"));
    const groups = url.searchParams.get("groups") === "region" ? "region" : "default";
    const adblock = url.searchParams.get("adblock") === "1";
    body = buildClash(nodes, { rules, mirror, origin: url.origin, groups, adblock, customRules });
    headers["content-type"] = "text/yaml; charset=utf-8";
    headers["profile-web-page-url"] = url.origin + "/";
    ext = "yaml";
    logTarget = "clash";
  } else if (
    target === "singbox-outbounds" ||
    target === "sing-box-outbounds" ||
    target === "sb-outbounds" ||
    target === "outbounds"
  ) {
    body = buildSingboxOutbounds(nodes);
    headers["content-type"] = "application/json; charset=utf-8";
    ext = "json";
    logTarget = "singbox-outbounds";
  } else if (target === "singbox" || target === "sing-box" || target === "sb") {
    const tun = url.searchParams.get("tun") !== "0";
    const rules = url.searchParams.get("rules") === "lite" ? "lite" : "full";
    const mirror = parseMirrorParam(url.searchParams.get("mirror"));
    const adblock = url.searchParams.get("adblock") === "1";
    body = buildSingbox(nodes, { tun, rules, mirror, origin: url.origin, adblock, customRules });
    headers["content-type"] = "application/json; charset=utf-8";
    ext = "json";
    logTarget = tun ? "singbox" : "singbox-notun";
  } else {
    body = buildBase64(nodes);
    headers["content-type"] = "text/plain; charset=utf-8";
    ext = "txt";
    logTarget = "base64";
  }

  headers["content-disposition"] = buildContentDisposition(safeTitle, ext);

  const etag = await computeEtag(body);
  headers["etag"] = etag;
  const inm = request.headers.get("if-none-match");
  const isNotModified = Boolean(
    inm && inm.split(",").some((t) => t.trim() === etag || t.trim() === `W/${etag}`)
  );

  const trackTask = recordComboAccess(env, id, {
    target: logTarget,
    userAgent: ua,
    ip: clientIp(request),
    status: isNotModified ? 304 : 200,
  }).catch(() => {});
  if (ctx) ctx.waitUntil(trackTask);
  else await trackTask;

  if (isNotModified) {
    return new Response(null, { status: 304, headers });
  }

  return new Response(body, { headers });
}
