/** 安全相关的常量与工具。 */

export const MAX_REMOTE_BYTES = 10 * 1024 * 1024; // 远端订阅最大 10MB
export const MAX_BODY_BYTES = 4 * 1024 * 1024; // 请求体最大 4MB
export const MAX_NODES = 5000; // 单次解析/订阅节点上限
export const MAX_URI_LENGTH = 8192; // 单条节点链接最大长度
const FETCH_TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 5;

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

/* ----------------------------- 内网 / SSRF 防护 ----------------------------- */

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^metadata\./i,
  /^instance-data$/i,
];

function isPrivateIpv4(host: string): boolean {
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!v4) return false;
  const parts = v4.slice(1).map(Number);
  if (parts.some((n) => n > 255)) return true;
  const [a, b, c] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmark
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // 组播 / 保留
  return false;
}

function isPrivateIp(host: string): boolean {
  if (isPrivateIpv4(host)) return true;

  // 处理 IPv4-mapped IPv6，例如 ::ffff:127.0.0.1 或 ::ffff:7f00:1
  const mappedV4 = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(host);
  if (mappedV4) return isPrivateIpv4(mappedV4[1]);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const ip = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateIpv4(ip);
  }

  if (host === "::1" || host === "::" || /^0+(:0+)*$/i.test(host)) return true;
  if (/^f[cd][0-9a-f]{0,2}:/i.test(host)) return true; // fc00::/7
  if (/^fe[89ab][0-9a-f]:/i.test(host)) return true; // fe80::/10
  if (/^ff[0-9a-f]{2}:/i.test(host)) return true; // ff00::/8 multicast
  return false;
}

export function validateRemoteUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpError(400, "订阅链接格式不正确");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HttpError(400, "仅支持 http/https 订阅链接");
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || PRIVATE_HOST_PATTERNS.some((re) => re.test(host)) || isPrivateIp(host)) {
    throw new HttpError(400, "不允许访问内网或保留地址");
  }
  return url;
}

/* ----------------------------- 限流读取 ----------------------------- */

async function readStreamLimited(
  stream: ReadableStream<Uint8Array> | null,
  contentLength: number,
  max: number
): Promise<string> {
  if (contentLength && contentLength > max) throw new HttpError(413, "内容过大");
  if (!stream) return "";

  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > max) {
        try {
          await reader.cancel();
        } catch {
          /* ignore */
        }
        throw new HttpError(413, "内容过大");
      }
      chunks.push(value);
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get("content-length") || 0);
  const text = await readStreamLimited(req.body, len, MAX_BODY_BYTES);
  if (!text) return {};
  try {
    const value = JSON.parse(text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    throw new HttpError(400, "请求体不是合法 JSON");
  }
}

/* ----------------------------- 拉取远端订阅（逐跳校验重定向） ----------------------------- */

export function sanitizeHeaderValue(raw: string | null | undefined, maxLen = 256): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[\r\n\0-\x1f\x7f]+/g, " ").trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, maxLen);
}

/** 拉取远端订阅文本并提取安全的 Subscription-Userinfo 响应头。 */
export async function fetchRemoteSubscription(rawUrl: string): Promise<{ text: string; userinfo?: string }> {
  let current = validateRemoteUrl(rawUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await fetch(current.toString(), {
        headers: { "user-agent": "Mozilla/5.0 (compatible; subs-worker/1.0)" },
        redirect: "manual",
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) throw new HttpError(502, `拉取订阅失败：无效的重定向 (${res.status})`);
        if (hop === MAX_REDIRECTS) throw new HttpError(502, "拉取订阅失败：重定向次数过多");
        current = validateRemoteUrl(new URL(loc, current).toString());
        continue;
      }

      if (!res.ok) throw new HttpError(502, `拉取订阅失败：HTTP ${res.status}`);
      const rawUserinfo = res.headers.get("subscription-userinfo");
      const userinfo =
        rawUserinfo && /^[A-Za-z0-9_=;.\s-]+$/.test(rawUserinfo)
          ? sanitizeHeaderValue(rawUserinfo, 256)
          : undefined;
      const text = await readStreamLimited(
        res.body,
        Number(res.headers.get("content-length") || 0),
        MAX_REMOTE_BYTES
      );
      return { text, userinfo };
    }
    throw new HttpError(502, "拉取订阅失败：重定向次数过多");
  } catch (e) {
    if ((e as Error)?.name === "AbortError") throw new HttpError(504, "拉取订阅超时");
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchRemoteText(rawUrl: string): Promise<string> {
  return (await fetchRemoteSubscription(rawUrl)).text;
}

/* ----------------------------- 响应头 ----------------------------- */

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join("; ");

export function addSecurityHeaders(headers: Headers): void {
  headers.set("x-content-type-options", "nosniff");
  headers.set("x-frame-options", "DENY");
  headers.set("referrer-policy", "no-referrer");
  headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  headers.set("content-security-policy", CSP);
  headers.set("permissions-policy", "geolocation=(), camera=(), microphone=()");
  headers.set("x-robots-tag", "noindex, nofollow");
}

/* ----------------------------- 限流（API 内存 + 认证接口 D1 持久化） ----------------------------- */

const buckets = new Map<string, { count: number; reset: number }>();

export function rateLimit(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (buckets.size > 10000) buckets.clear();
  const entry = buckets.get(key);
  if (!entry || now > entry.reset) {
    buckets.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  if (entry.count >= limit) return false;
  entry.count++;
  return true;
}

/**
 * 原子预扣一次尝试：单条 UPSERT ... RETURNING 完成计数+判断，
 * 并发请求不会都先通过检查再各自触发 PBKDF2。
 * 返回 false 表示已达到上限（本次调用同样计入）。
 */
export async function consumeRateLimitD1(
  db: D1Database,
  bucket: string,
  limit: number,
  windowSec = 300
): Promise<boolean> {
  const now = Date.now();
  const resetAt = now + Math.max(60, windowSec) * 1000;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (bucket, count, reset_at) VALUES (?, 1, ?)
       ON CONFLICT(bucket) DO UPDATE SET
         count = CASE WHEN rate_limits.reset_at <= ? THEN 1 ELSE rate_limits.count + 1 END,
         reset_at = CASE WHEN rate_limits.reset_at <= ? THEN ? ELSE rate_limits.reset_at END
       RETURNING count`
    )
    .bind(bucket, resetAt, now, now, resetAt)
    .first<{ count: number }>();
  const count = Number(row?.count ?? 0);
  return count <= limit;
}

/** 操作成功后清空该 bucket 的尝试计数。 */
export async function clearRateLimitD1(db: D1Database, bucket: string): Promise<void> {
  await db.prepare("DELETE FROM rate_limits WHERE bucket = ?").bind(bucket).run();
}
