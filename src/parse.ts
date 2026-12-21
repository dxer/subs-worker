import type { ProxyNode } from "./types";
import { looksLikeClashYaml, parseClashYaml } from "./clash-parse";
import { looksLikeSingboxJson, parseSingboxJson } from "./singbox-parse";
import { looksLikeSurgeConfig, parseSurgeConfig } from "./surge-parse";

/* ----------------------------- 基础工具 ----------------------------- */

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function b64ToBytes(input: string): Uint8Array {
  let s = input.trim().replace(/-/g, "+").replace(/_/g, "/").replace(/\s+/g, "");
  const pad = s.length % 4;
  if (pad === 2) s += "==";
  else if (pad === 3) s += "=";
  else if (pad === 1) s += "===";
  const bin = atob(s);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function b64decode(input: string): string {
  return new TextDecoder().decode(b64ToBytes(input));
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

/**
 * 从 WS path（例如 `/ws?ed=2048`）及外层 query params 中提取 Early Data 参数，
 * 并返回去掉 `?ed=`/`?eh=` 后的干净 path。
 */
function extractWsEarlyData(
  rawPath: string,
  params?: URLSearchParams
): { path: string; maxEarlyData?: number; earlyDataHeaderName?: string } {
  let path = rawPath || "/";
  let maxEarlyData: number | undefined;
  let earlyDataHeaderName: string | undefined;

  const qIdx = path.indexOf("?");
  if (qIdx >= 0) {
    const base = path.slice(0, qIdx) || "/";
    const inner = new URLSearchParams(path.slice(qIdx + 1));
    let stripped = false;
    const innerEd = inner.get("ed") ?? inner.get("max-early-data") ?? inner.get("maxEarlyData");
    if (innerEd !== null) {
      const n = toInt(innerEd, 0);
      if (n > 0) maxEarlyData = n;
      inner.delete("ed");
      inner.delete("max-early-data");
      inner.delete("maxEarlyData");
      stripped = true;
    }
    const innerEh = inner.get("eh") ?? inner.get("early-data-header-name") ?? inner.get("earlyDataHeaderName");
    if (innerEh !== null) {
      if (innerEh.trim()) earlyDataHeaderName = innerEh.trim();
      inner.delete("eh");
      inner.delete("early-data-header-name");
      inner.delete("earlyDataHeaderName");
      stripped = true;
    }
    if (stripped) {
      const rest = inner.toString();
      path = rest ? `${base}?${rest}` : base;
    }
  }

  if (params) {
    const ed = params.get("ed") ?? params.get("max-early-data") ?? params.get("maxEarlyData");
    if (ed !== null && maxEarlyData === undefined) {
      const n = toInt(ed, 0);
      if (n > 0) maxEarlyData = n;
    }
    const eh = params.get("eh") ?? params.get("early-data-header-name") ?? params.get("earlyDataHeaderName");
    if (eh && !earlyDataHeaderName) earlyDataHeaderName = eh.trim();
  }

  if (maxEarlyData && !earlyDataHeaderName) {
    earlyDataHeaderName = "Sec-WebSocket-Protocol";
  }

  return { path, maxEarlyData, earlyDataHeaderName };
}

function normalizeJsonExtra(raw: string | null | undefined): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return JSON.stringify(parsed);
    }
  } catch {
    /* ignore malformed extra json */
  }
  return undefined;
}

function extractFirstPort(portSpec: string): number {
  const m = /(\d{1,5})/.exec(portSpec);
  const n = m ? parseInt(m[1], 10) : 0;
  return n > 0 && n <= 65535 ? n : 443;
}

/* ----------------------------- 各协议解析 ----------------------------- */

function parseVmess(uri: string): ProxyNode {
  const raw = uri.slice("vmess://".length);
  const hashIdx = raw.indexOf("#");
  const frag = hashIdx >= 0 ? safeDecode(raw.slice(hashIdx + 1)) : "";
  const payload = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const j = JSON.parse(b64decode(payload));

  let net = String(j.net || "tcp").toLowerCase();
  if (net === "splithttp") net = "xhttp";
  let wsPath = "";
  let wsHost = "";
  let wsMaxEarlyData: number | undefined;
  let wsEarlyDataHeaderName: string | undefined;
  let grpcServiceName = "";
  let httpPath = "";
  let httpHost = "";
  let xhttpPath = "";
  let xhttpHost = "";
  let xhttpMode = "";
  let xhttpExtra: string | undefined;
  if (net === "ws" || net === "httpupgrade") {
    const rawPath = String(j.path || "/");
    if (net === "ws") {
      const ed = extractWsEarlyData(rawPath);
      wsPath = ed.path;
      wsMaxEarlyData = ed.maxEarlyData ?? (toInt(j.ed ?? j.maxEarlyData, 0) || undefined);
      wsEarlyDataHeaderName =
        ed.earlyDataHeaderName ?? (String(j.eh || j.earlyDataHeaderName || "").trim() || undefined);
      if (wsMaxEarlyData && !wsEarlyDataHeaderName) wsEarlyDataHeaderName = "Sec-WebSocket-Protocol";
    } else {
      wsPath = rawPath;
    }
    wsHost = String(j.host || "");
  } else if (net === "grpc") {
    grpcServiceName = String(j.path || j.host || j.serviceName || "");
  } else if (net === "h2" || net === "http") {
    httpPath = String(j.path || "/");
    httpHost = String(j.host || "");
  } else if (net === "xhttp") {
    xhttpPath = String(j.path || "/");
    xhttpHost = String(j.host || "");
    xhttpMode = String(j.mode || j.type || "");
    if (j.mode === undefined && xhttpMode === "none") xhttpMode = "";
    xhttpExtra = normalizeJsonExtra(
      typeof j.extra === "object" && j.extra ? JSON.stringify(j.extra) : String(j.extra || "")
    );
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
    wsMaxEarlyData,
    wsEarlyDataHeaderName,
    grpcServiceName: grpcServiceName || undefined,
    httpPath: httpPath || undefined,
    httpHost: httpHost || undefined,
    xhttpPath: xhttpPath || undefined,
    xhttpHost: xhttpHost || undefined,
    xhttpMode: xhttpMode || undefined,
    xhttpExtra,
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
  let net = (p.get("type") || "tcp").toLowerCase();
  if (net === "splithttp") net = "xhttp";

  let wsPath: string | undefined;
  let wsHost: string | undefined;
  let wsMaxEarlyData: number | undefined;
  let wsEarlyDataHeaderName: string | undefined;
  let grpcServiceName: string | undefined;
  let httpPath: string | undefined;
  let httpHost: string | undefined;
  let xhttpPath: string | undefined;
  let xhttpHost: string | undefined;
  let xhttpMode: string | undefined;
  let xhttpExtra: string | undefined;
  if (net === "ws") {
    const ed = extractWsEarlyData(p.get("path") || "/", p);
    wsPath = ed.path;
    wsMaxEarlyData = ed.maxEarlyData;
    wsEarlyDataHeaderName = ed.earlyDataHeaderName;
    wsHost = p.get("host") || undefined;
  } else if (net === "httpupgrade") {
    wsPath = p.get("path") || "/";
    wsHost = p.get("host") || undefined;
  } else if (net === "grpc") {
    grpcServiceName = p.get("serviceName") || undefined;
  } else if (net === "h2" || net === "http") {
    httpPath = p.get("path") || "/";
    httpHost = p.get("host") || undefined;
  } else if (net === "xhttp") {
    xhttpPath = p.get("path") || "/";
    xhttpHost = p.get("host") || undefined;
    xhttpMode = p.get("mode") || undefined;
    xhttpExtra = normalizeJsonExtra(p.get("extra"));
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
    wsMaxEarlyData,
    wsEarlyDataHeaderName,
    grpcServiceName,
    httpPath,
    httpHost,
    xhttpPath,
    xhttpHost,
    xhttpMode,
    xhttpExtra,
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
  let wsMaxEarlyData: number | undefined;
  let wsEarlyDataHeaderName: string | undefined;
  let grpcServiceName: string | undefined;
  if (net === "ws") {
    const ed = extractWsEarlyData(p.get("path") || "/", p);
    wsPath = ed.path;
    wsMaxEarlyData = ed.maxEarlyData;
    wsEarlyDataHeaderName = ed.earlyDataHeaderName;
    wsHost = p.get("host") || undefined;
  } else if (net === "httpupgrade") {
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
    wsMaxEarlyData,
    wsEarlyDataHeaderName,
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
  // 支持 authority 中直接写端口跳跃范围，如 hy2://pass@example.com:20000-50000/?...
  let normalized = uri.replace(/^(hysteria2|hy2):\/\//i, "http://");
  let authorityPorts: string | undefined;
  const authMatch = /^http:\/\/([^/?#]+)(.*)$/.exec(normalized);
  if (authMatch) {
    const authority = authMatch[1];
    const rest = authMatch[2];
    const rangeMatch = /^(.*):(\d{1,5}(?:[-,]\d{1,5})+)$/.exec(authority);
    if (rangeMatch) {
      authorityPorts = rangeMatch[2];
      normalized = `http://${rangeMatch[1]}:${extractFirstPort(authorityPorts)}${rest}`;
    }
  }

  const u = new URL(normalized);
  const p = u.searchParams;
  const user = safeDecode(u.username);
  const pass = safeDecode(u.password);
  const password = pass ? `${user}:${pass}` : user;
  const server = stripBrackets(u.hostname);
  const ports = p.get("mport") || p.get("ports") || authorityPorts || undefined;
  const hopInterval =
    p.get("hop-interval") || p.get("hop_interval") || p.get("hopInterval") || undefined;

  return {
    id: hashStr(uri),
    type: "hysteria2",
    name: safeDecode(u.hash.slice(1)) || `${server}:${u.port || 443}`,
    uri,
    server,
    port: toInt(u.port, ports ? extractFirstPort(ports) : 443),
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
    ports,
    hopInterval: hopInterval?.trim() || undefined,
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

function readTlsVarint(bytes: Uint8Array, offset: number): [number, number] {
  if (offset >= bytes.length) throw new Error("TLV truncated");
  const first = bytes[offset];
  const prefix = first >> 6;
  const len = 1 << prefix; // 1, 2, 4, 8
  if (offset + len > bytes.length) throw new Error("TLV varint truncated");
  let value = first & 0x3f;
  for (let i = 1; i < len; i++) {
    value = value * 256 + bytes[offset + i];
  }
  return [value, offset + len];
}

/** 解析 TrustTunnel 官方 TLV deep link（tt://?<base64url>）。 */
function parseTrustTunnelDeepLink(uri: string, payload: string, frag: string): ProxyNode {
  const bytes = b64ToBytes(payload);
  const decoder = new TextDecoder();
  let offset = 0;
  let hostname = "";
  const addresses: string[] = [];
  let sni: string | undefined;
  let username = "";
  let password = "";
  let skipVerify = false;
  let quic = false;
  let displayName = "";

  while (offset < bytes.length) {
    let tag: number;
    let len: number;
    [tag, offset] = readTlsVarint(bytes, offset);
    [len, offset] = readTlsVarint(bytes, offset);
    if (offset + len > bytes.length) throw new Error("TLV value truncated");
    const slice = bytes.subarray(offset, offset + len);
    offset += len;

    if (tag === 0x01) hostname = decoder.decode(slice).trim();
    else if (tag === 0x02) addresses.push(decoder.decode(slice).trim());
    else if (tag === 0x03) sni = decoder.decode(slice).trim() || undefined;
    else if (tag === 0x05) username = decoder.decode(slice);
    else if (tag === 0x06) password = decoder.decode(slice);
    else if (tag === 0x07) skipVerify = len > 0 && slice[0] === 0x01;
    else if (tag === 0x09) quic = len > 0 && slice[0] === 0x02; // 0x01=http2, 0x02=http3
    else if (tag === 0x0c) displayName = decoder.decode(slice).trim();
  }

  let server = hostname;
  let port = 443;
  if (addresses.length > 0 && addresses[0]) {
    const [addrHost, addrPort] = splitHostPort(addresses[0]);
    if (addrPort > 0) port = addrPort;
    if (!server && addrHost) server = stripBrackets(addrHost);
  }
  if (!server) throw new Error("TrustTunnel deep link 缺少 hostname");

  return {
    id: hashStr(uri),
    type: "trusttunnel",
    name: frag || displayName || `${server}:${port}`,
    uri,
    server,
    port,
    username: username || undefined,
    password: password || undefined,
    tls: true,
    sni: sni || hostname || undefined,
    allowInsecure: skipVerify || undefined,
    quic: quic || undefined,
  };
}

function parseTrustTunnel(uri: string): ProxyNode {
  const deepMatch = /^tt:\/\/\?([^#]*)(?:#(.*))?$/i.exec(uri);
  if (deepMatch && deepMatch[1]) {
    return parseTrustTunnelDeepLink(uri, deepMatch[1], deepMatch[2] ? safeDecode(deepMatch[2]) : "");
  }

  const u = new URL(uri.replace(/^(trusttunnel|tt):\/\//i, "http://"));
  const p = u.searchParams;
  const server = stripBrackets(u.hostname);
  const port = toInt(u.port, 443);
  const username = safeDecode(u.username) || p.get("username") || undefined;
  const password = safeDecode(u.password) || p.get("password") || undefined;
  const quic = truthy(p.get("quic")) || p.get("upstream_protocol")?.toLowerCase() === "http3";
  const maxConnections = toInt(p.get("max_connections") || p.get("max-connections"), 0) || undefined;
  const minStreams = toInt(p.get("min_streams") || p.get("min-streams"), 0) || undefined;
  const maxStreams = toInt(p.get("max_streams") || p.get("max-streams"), 0) || undefined;

  return {
    id: hashStr(uri),
    type: "trusttunnel",
    name: safeDecode(u.hash.slice(1)) || `${server}:${port}`,
    uri,
    server,
    port,
    username,
    password,
    tls: true,
    sni: p.get("sni") || p.get("peer") || undefined,
    alpn: parseAlpn(p.get("alpn")),
    fingerprint: p.get("fp") || p.get("fingerprint") || undefined,
    allowInsecure: truthy(p.get("insecure")) || truthy(p.get("allowInsecure")) || truthy(p.get("skip-cert-verify")),
    quic: quic || undefined,
    congestionControl:
      p.get("congestion_control") || p.get("congestion-controller") || p.get("congestion") || undefined,
    bbrProfile: p.get("bbr_profile") || p.get("bbr-profile") || undefined,
    maxConnections,
    minStreams,
    maxStreams,
  };
}

function parseSnell(uri: string): ProxyNode {
  const u = new URL(uri.replace(/^snell:\/\//i, "http://"));
  const p = u.searchParams;
  const user = safeDecode(u.username);
  const pass = safeDecode(u.password);
  const psk = pass ? `${user}:${pass}` : user || p.get("psk") || "";
  const server = stripBrackets(u.hostname);
  const port = toInt(u.port, 443);
  const versionRaw = p.get("version") || p.get("ver");
  const snellVersion = versionRaw ? toInt(versionRaw, 0) || undefined : undefined;
  const reuse = p.has("reuse") ? truthy(p.get("reuse")) : undefined;
  const obfsMode = p.get("obfs") || p.get("obfs-mode") || p.get("obfs_mode") || undefined;
  const obfsHost = p.get("obfs-host") || p.get("obfs_host") || p.get("host") || undefined;
  const obfsPassword = p.get("obfs-password") || p.get("obfs_password") || undefined;
  const obfsVersionRaw = p.get("obfs-version") || p.get("obfs_version");
  const obfsVersion = obfsVersionRaw ? toInt(obfsVersionRaw, 0) || undefined : undefined;
  const obfsAlpn = parseAlpn(p.get("obfs-alpn") || p.get("alpn"));
  const snellMode = p.get("mode") || undefined;

  return {
    id: hashStr(uri),
    type: "snell",
    name: safeDecode(u.hash.slice(1)) || `${server}:${port}`,
    uri,
    server,
    port,
    psk,
    snellVersion,
    reuse,
    snellObfsMode: obfsMode,
    snellObfsHost: obfsHost,
    snellObfsPassword: obfsPassword,
    snellObfsVersion: obfsVersion,
    snellObfsAlpn: obfsAlpn,
    snellMode,
    fingerprint: p.get("fp") || p.get("fingerprint") || undefined,
  };
}

/* ----------------------------- 统一入口 ----------------------------- */

export function parseUri(uri: string): ProxyNode | null {
  const trimmed = uri.trim();
  const m = /^(vmess|vless|trojan|ss|hysteria2|hy2|tuic|anytls|trusttunnel|tt|snell):\/\//i.exec(trimmed);
  if (!m) return null;
  let type = m[1].toLowerCase();
  if (type === "hy2") type = "hysteria2";
  if (type === "tt") type = "trusttunnel";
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
    case "trusttunnel":
      return parseTrustTunnel(trimmed);
    case "snell":
      return parseSnell(trimmed);
    default:
      return null;
  }
}

const SCHEME_RE = /^(vmess|vless|trojan|ss|hysteria2|hy2|tuic|anytls|trusttunnel|tt|snell):\/\//i;

/** 解析一段订阅文本（支持 URI 列表、整体 base64 编码、Clash YAML/JSON、sing-box JSON、Surge 配置）。 */
export function parseContent(content: string): { nodes: ProxyNode[]; errors: string[] } {
  let text = content.trim();
  if (!text) return { nodes: [], errors: [] };

  if (looksLikeSingboxJson(text)) {
    const sbRes = parseSingboxJson(text);
    if (sbRes.nodes.length > 0 || sbRes.errors.length > 0) return sbRes;
  }

  if (looksLikeClashYaml(text)) {
    const clashRes = parseClashYaml(text);
    if (clashRes.nodes.length > 0 || clashRes.errors.length > 0) return clashRes;
  }

  if (looksLikeSurgeConfig(text)) {
    const surgeRes = parseSurgeConfig(text);
    if (surgeRes.nodes.length > 0 || surgeRes.errors.length > 0) return surgeRes;
  }

  if (!SCHEME_RE.test(text)) {
    try {
      const decoded = b64decode(text);
      if (SCHEME_RE.test(decoded)) text = decoded;
      else if (looksLikeSingboxJson(decoded)) {
        const sbRes = parseSingboxJson(decoded);
        if (sbRes.nodes.length > 0 || sbRes.errors.length > 0) return sbRes;
      } else if (looksLikeClashYaml(decoded)) {
        const clashRes = parseClashYaml(decoded);
        if (clashRes.nodes.length > 0 || clashRes.errors.length > 0) return clashRes;
      } else if (looksLikeSurgeConfig(decoded)) {
        const surgeRes = parseSurgeConfig(decoded);
        if (surgeRes.nodes.length > 0 || surgeRes.errors.length > 0) return surgeRes;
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
