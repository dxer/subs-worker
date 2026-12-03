import type { ProxyNode } from "./types";
import { looksLikeClashYaml, parseClashYaml } from "./clash-parse";

/* ----------------------------- 基础工具 ----------------------------- */

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function b64decode(input: string): string {
  let s = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  s = s.replace(/\s+/g, "");
  const pad = s.length % 4;
  if (pad === 2) s += "==";
  else if (pad === 3) s += "=";
  else if (pad === 1) s += "===";
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function b64encode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(bin);
}

function hashStr(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

function stripBrackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

function splitHostPort(s: string): [string, number] {
  s = s.trim();
  if (s.startsWith("[")) {
    const end = s.indexOf("]");
    const host = s.slice(1, end);
    const rest = s.slice(end + 1);
    const port = rest.startsWith(":") ? parseInt(rest.slice(1), 10) || 0 : 0;
    return [host, port];
  }
  const i = s.lastIndexOf(":");
  if (i < 0) return [s, 0];
  return [s.slice(0, i), parseInt(s.slice(i + 1), 10) || 0];
}

function toInt(v: unknown, def = 0): number {
  const n = parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? n : def;
}

function truthy(v: string | null | undefined): boolean {
  return v === "1" || v === "true" || v === "yes";
}

function parseAlpn(v: unknown): string[] | undefined {
  if (!v) return undefined;
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  return String(v)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
}

/* ----------------------------- 各协议解析 ----------------------------- */

function parseVmess(uri: string): ProxyNode {
  const raw = uri.slice("vmess://".length);
  const hashIdx = raw.indexOf("#");
  const frag = hashIdx >= 0 ? safeDecode(raw.slice(hashIdx + 1)) : "";
  const payload = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const j = JSON.parse(b64decode(payload));

  const net = String(j.net || "tcp").toLowerCase();
  let wsPath = "";
  let wsHost = "";
  let grpcServiceName = "";
  let httpPath = "";
  let httpHost = "";
  if (net === "ws") {
    wsPath = String(j.path || "/");
    wsHost = String(j.host || "");
  } else if (net === "grpc") {
    grpcServiceName = String(j.path || j.host || j.serviceName || "");
  } else if (net === "h2" || net === "http") {
    httpPath = String(j.path || "/");
    httpHost = String(j.host || "");
  }

  const tls =
    String(j.tls || "").toLowerCase() === "tls" ||
    String(j.tls) === "true" ||
    String(j.tls) === "1";
  const server = String(j.add || "");
  const name = String(j.ps || frag || `${server}:${j.port}`);

  return {
    id: hashStr(uri),
    type: "vmess",
    name,
    uri,
    server,
    port: toInt(j.port, 443),
    uuid: String(j.id || ""),
    alterId: toInt(j.aid, 0),
    security: String(j.scy || j.security || "auto"),
    network: net,
    wsPath: wsPath || undefined,
    wsHost: wsHost || undefined,
    grpcServiceName: grpcServiceName || undefined,
    httpPath: httpPath || undefined,
    httpHost: httpHost || undefined,
    tls,
    sni: String(j.sni || j.host || "") || undefined,
    alpn: parseAlpn(j.alpn),
    fingerprint: String(j.fp || "") || undefined,
    allowInsecure: j.verify_cert === false || j.allowInsecure === true,
  };
}

function parseVless(uri: string): ProxyNode {
  const u = new URL(uri.replace(/^vless:\/\//i, "http://"));
  const p = u.searchParams;
  const security = (p.get("security") || "none").toLowerCase();
  const net = (p.get("type") || "tcp").toLowerCase();

  let wsPath: string | undefined;
  let wsHost: string | undefined;
  let grpcServiceName: string | undefined;
  let httpPath: string | undefined;
  let httpHost: string | undefined;
  if (net === "ws" || net === "httpupgrade") {
    wsPath = p.get("path") || "/";
    wsHost = p.get("host") || undefined;
  } else if (net === "grpc") {
    grpcServiceName = p.get("serviceName") || undefined;
  } else if (net === "h2" || net === "http") {
    httpPath = p.get("path") || "/";
    httpHost = p.get("host") || undefined;
  }

  const server = stripBrackets(u.hostname);
  const name = safeDecode(u.hash.slice(1)) || `${server}:${u.port || 443}`;
  const isTls = security === "tls" || security === "reality";

  return {
    id: hashStr(uri),
    type: "vless",
    name,
    uri,
    server,
    port: toInt(u.port, 443),
    uuid: safeDecode(u.username),
    flow: p.get("flow") || undefined,
    network: net,
    wsPath,
    wsHost,
    grpcServiceName,
    httpPath,
    httpHost,
    tls: isTls,
    sni: p.get("sni") || p.get("host") || undefined,
    alpn: parseAlpn(p.get("alpn")),
    fingerprint: p.get("fp") || undefined,
    allowInsecure: p.get("allowInsecure") === "1" || p.get("allowInsecure") === "true",
    realityPublicKey: security === "reality" ? p.get("pbk") || undefined : undefined,
    realityShortId: security === "reality" ? p.get("sid") || undefined : undefined,
  };
}

function parseTrojan(uri: string): ProxyNode {
  const u = new URL(uri.replace(/^trojan:\/\//i, "http://"));
  const p = u.searchParams;
  const net = (p.get("type") || "tcp").toLowerCase();

  let wsPath: string | undefined;
  let wsHost: string | undefined;
  let grpcServiceName: string | undefined;
  if (net === "ws" || net === "httpupgrade") {
    wsPath = p.get("path") || "/";
    wsHost = p.get("host") || undefined;
  } else if (net === "grpc") {
    grpcServiceName = p.get("serviceName") || undefined;
  }

  const server = stripBrackets(u.hostname);
  const name = safeDecode(u.hash.slice(1)) || `${server}:${u.port || 443}`;

  return {
    id: hashStr(uri),
    type: "trojan",
    name,
    uri,
    server,
    port: toInt(u.port, 443),
    password: safeDecode(u.username),
    network: net,
    wsPath,
    wsHost,
    grpcServiceName,
    tls: true,
    sni: p.get("sni") || p.get("peer") || undefined,
    alpn: parseAlpn(p.get("alpn")),
    fingerprint: p.get("fp") || undefined,
    allowInsecure: p.get("allowInsecure") === "1" || p.get("allowInsecure") === "true",
  };
}

function parseSS(uri: string): ProxyNode {
  let rest = uri.slice("ss://".length);

  let name = "";
  const hashIdx = rest.indexOf("#");
  if (hashIdx >= 0) {
    name = safeDecode(rest.slice(hashIdx + 1));
    rest = rest.slice(0, hashIdx);
  }

  let query = "";
  const qIdx = rest.indexOf("?");
  if (qIdx >= 0) {
    query = rest.slice(qIdx + 1);
    rest = rest.slice(0, qIdx);
  }

  let method = "";
  let password = "";
  let server = "";
  let port = 0;

  if (rest.includes("@")) {
    // SIP002: base64(method:password)@host:port 或 method:password@host:port
    const at = rest.lastIndexOf("@");
    let userinfo = safeDecode(rest.slice(0, at));
    const hostport = rest.slice(at + 1);
    let cred: string;
    if (userinfo.includes(":")) cred = userinfo;
    else {
      try {
        cred = b64decode(userinfo);
      } catch {
        cred = userinfo;
      }
    }
    const ci = cred.indexOf(":");
    method = cred.slice(0, ci);
    password = cred.slice(ci + 1);
    [server, port] = splitHostPort(hostport);
  } else {
    // 旧格式: base64(method:password@host:port)
    const dec = b64decode(rest);
    const at = dec.lastIndexOf("@");
    const cred = dec.slice(0, at);
    const hostport = dec.slice(at + 1);
    const ci = cred.indexOf(":");
    method = cred.slice(0, ci);
    password = cred.slice(ci + 1);
    [server, port] = splitHostPort(hostport);
  }

  let plugin: string | undefined;
  if (query) {
    const p = new URLSearchParams(query);
    plugin = p.get("plugin") || undefined;
  }

  if (!name) name = `${server}:${port}`;

  return {
    id: hashStr(uri),
    type: "ss",
    name,
    uri,
    server: stripBrackets(server),
    port,
    method,
    password,
    network: "tcp",
    plugin,
  };
}

function parseHysteria2(uri: string): ProxyNode {
  const u = new URL(uri.replace(/^(hysteria2|hy2):\/\//i, "http://"));
  const p = u.searchParams;
  const user = safeDecode(u.username);
  const pass = safeDecode(u.password);
  const password = pass ? `${user}:${pass}` : user;
  const server = stripBrackets(u.hostname);

  return {
    id: hashStr(uri),
    type: "hysteria2",
    name: safeDecode(u.hash.slice(1)) || `${server}:${u.port || 443}`,
    uri,
    server,
    port: toInt(u.port, 443),
    password,
    tls: true,
    sni: p.get("sni") || p.get("peer") || undefined,
    alpn: parseAlpn(p.get("alpn")),
    allowInsecure: truthy(p.get("insecure")) || truthy(p.get("allowInsecure")),
    obfs: p.get("obfs") || undefined,
    obfsPassword: p.get("obfs-password") || p.get("obfsPassword") || undefined,
    up: p.get("up") || undefined,
    down: p.get("down") || undefined,
    certPin: p.get("pinSHA256") || undefined,
  };
}

function parseTuic(uri: string): ProxyNode {
  const u = new URL(uri.replace(/^tuic:\/\//i, "http://"));
  const p = u.searchParams;
  const server = stripBrackets(u.hostname);

  return {
    id: hashStr(uri),
    type: "tuic",
    name: safeDecode(u.hash.slice(1)) || `${server}:${u.port || 443}`,
    uri,
    server,
    port: toInt(u.port, 443),
    uuid: safeDecode(u.username),
    password: safeDecode(u.password),
    tls: true,
    sni: p.get("sni") || p.get("peer") || undefined,
    alpn: parseAlpn(p.get("alpn")),
    allowInsecure:
      truthy(p.get("allow_insecure")) || truthy(p.get("allowInsecure")) || truthy(p.get("insecure")),
    congestionControl:
      p.get("congestion_control") || p.get("congestion-controller") || p.get("congestion") || undefined,
    udpRelayMode: p.get("udp_relay_mode") || p.get("udp-relay-mode") || undefined,
    disableSni: truthy(p.get("disable_sni")) || truthy(p.get("disable-sni")),
    reduceRtt: truthy(p.get("reduce_rtt")) || truthy(p.get("reduce-rtt")),
  };
}

function parseAnytls(uri: string): ProxyNode {
  const u = new URL(uri.replace(/^anytls:\/\//i, "http://"));
  const p = u.searchParams;
  const user = safeDecode(u.username);
  const pass = safeDecode(u.password);
  const password = pass ? `${user}:${pass}` : user;
  const server = stripBrackets(u.hostname);

  return {
    id: hashStr(uri),
    type: "anytls",
    name: safeDecode(u.hash.slice(1)) || `${server}:${u.port || 443}`,
    uri,
    server,
    port: toInt(u.port, 443),
    password,
    tls: true,
    sni: p.get("sni") || p.get("peer") || undefined,
    alpn: parseAlpn(p.get("alpn")),
    fingerprint: p.get("fp") || p.get("fingerprint") || undefined,
    allowInsecure: truthy(p.get("insecure")) || truthy(p.get("allowInsecure")),
  };
}

/* ----------------------------- 统一入口 ----------------------------- */

export function parseUri(uri: string): ProxyNode | null {
  const trimmed = uri.trim();
  const m = /^(vmess|vless|trojan|ss|hysteria2|hy2|tuic|anytls):\/\//i.exec(trimmed);
  if (!m) return null;
  let type = m[1].toLowerCase();
  if (type === "hy2") type = "hysteria2";
  switch (type) {
    case "vmess":
      return parseVmess(trimmed);
    case "vless":
      return parseVless(trimmed);
    case "trojan":
      return parseTrojan(trimmed);
    case "ss":
      return parseSS(trimmed);
    case "hysteria2":
      return parseHysteria2(trimmed);
    case "tuic":
      return parseTuic(trimmed);
    case "anytls":
      return parseAnytls(trimmed);
    default:
      return null;
  }
}

const SCHEME_RE = /^(vmess|vless|trojan|ss|hysteria2|hy2|tuic|anytls):\/\//i;

/** 解析一段订阅文本（支持 URI 列表、整体 base64 编码，或 Clash YAML/JSON）。 */
export function parseContent(content: string): { nodes: ProxyNode[]; errors: string[] } {
  let text = content.trim();
  if (!text) return { nodes: [], errors: [] };

  if (looksLikeClashYaml(text)) {
    const clashRes = parseClashYaml(text);
    if (clashRes.nodes.length > 0 || clashRes.errors.length > 0) return clashRes;
  }

  if (!SCHEME_RE.test(text)) {
    try {
      const decoded = b64decode(text);
      if (SCHEME_RE.test(decoded)) text = decoded;
      else if (looksLikeClashYaml(decoded)) {
        const clashRes = parseClashYaml(decoded);
        if (clashRes.nodes.length > 0 || clashRes.errors.length > 0) return clashRes;
      }
    } catch {
      /* 不是 base64，按原文处理 */
    }
  }

  const nodes: ProxyNode[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  for (const line of text.split(/\r?\n/)) {
    const raw = line.trim();
    if (!raw || !SCHEME_RE.test(raw)) continue;
    try {
      const node = parseUri(raw);
      if (node && !seen.has(node.uri)) {
        seen.add(node.uri);
        nodes.push(node);
      }
    } catch (e) {
      errors.push(`${raw.slice(0, 48)}… ${(e as Error).message}`);
    }
  }

  return { nodes, errors };
}
