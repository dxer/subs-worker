import type { ProxyNode } from "./types";

function hashStr(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

function fmtHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function toInt(v: string | undefined, fallback = 0): number {
  const n = parseInt(String(v ?? "").trim(), 10);
  return Number.isFinite(n) ? n : fallback;
}

function truthy(v: string | undefined): boolean {
  if (!v) return false;
  const s = v.trim().toLowerCase();
  return s === "true" || s === "1" || s === "yes";
}

function unquote(v: string): string {
  const s = v.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

/** 逗号分割，尊重引号。 */
function splitSurgeArgs(raw: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === quote && raw[i - 1] !== "\\") quote = null;
      cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ",") {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const SURGE_PROXY_LINE_RE =
  /^[^=\r\n#;]+=\s*(snell|ss|shadowsocks|vmess|trojan|hysteria2|tuic|tuic-v5)\s*,/i;

export function looksLikeSurgeConfig(text: string): boolean {
  const lines = text.split(/\r?\n/);
  let hits = 0;
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith(";") || t.startsWith("//")) continue;
    if (/^\[Proxy\]$/i.test(t)) return true;
    if (SURGE_PROXY_LINE_RE.test(t)) {
      hits++;
      if (hits >= 1) return true;
    }
  }
  return false;
}

function b64encodeAscii(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function parseSurgeLine(line: string): ProxyNode | null {
  const eq = line.indexOf("=");
  if (eq <= 0) return null;
  const name = line.slice(0, eq).trim();
  const rhs = line.slice(eq + 1).trim();
  const parts = splitSurgeArgs(rhs);
  if (parts.length < 3 || !name) return null;

  const rawType = parts[0].toLowerCase();
  const server = unquote(parts[1]).replace(/^\[|\]$/g, "");
  const port = toInt(parts[2], 0);
  if (!server || port <= 0) return null;

  const opts: Record<string, string> = {};
  for (const part of parts.slice(3)) {
    const idx = part.indexOf("=");
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim().toLowerCase();
    const v = unquote(part.slice(idx + 1));
    opts[k] = v;
  }

  const hostFmt = fmtHost(server);
  const sni = opts["sni"] || opts["servername"] || undefined;
  const allowInsecure = truthy(opts["skip-cert-verify"]) ? true : undefined;

  if (rawType === "snell") {
    const psk = opts["psk"] || opts["password"] || "";
    if (!psk) return null;
    const version = opts["version"] ? toInt(opts["version"], 0) || undefined : undefined;
    const reuse = opts["reuse"] !== undefined ? truthy(opts["reuse"]) : undefined;
    const obfsMode = opts["obfs"] || undefined;
    const obfsHost = opts["obfs-host"] || undefined;
    const qs = new URLSearchParams();
    if (version) qs.set("version", String(version));
    if (reuse !== undefined) qs.set("reuse", reuse ? "1" : "0");
    if (obfsMode) qs.set("obfs", obfsMode);
    if (obfsHost) qs.set("obfs-host", obfsHost);
    const q = qs.toString();
    const uri = `snell://${encodeURIComponent(psk)}@${hostFmt}:${port}${q ? "?" + q : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type: "snell",
      name,
      uri,
      server,
      port,
      psk,
      snellVersion: version,
      reuse,
      snellObfsMode: obfsMode,
      snellObfsHost: obfsHost,
    };
  }

  if (rawType === "ss" || rawType === "shadowsocks") {
    const method = opts["encrypt-method"] || opts["cipher"] || "";
    const password = opts["password"] || "";
    if (!method || !password) return null;
    const userInfo = b64encodeAscii(`${method}:${password}`).replace(/=+$/g, "");
    const qs = new URLSearchParams();
    let plugin: string | undefined;
    if (opts["obfs"]) {
      const pParts = [`obfs-local`, `obfs=${opts["obfs"]}`];
      if (opts["obfs-host"]) pParts.push(`obfs-host=${opts["obfs-host"]}`);
      plugin = pParts.join(";");
      qs.set("plugin", plugin);
    } else if (opts["shadow-tls-password"]) {
      const pParts = [`shadow-tls`, `password=${opts["shadow-tls-password"]}`];
      if (opts["shadow-tls-sni"]) pParts.push(`host=${opts["shadow-tls-sni"]}`);
      if (opts["shadow-tls-version"]) pParts.push(`version=${opts["shadow-tls-version"]}`);
      plugin = pParts.join(";");
      qs.set("plugin", plugin);
    }
    const q = qs.toString();
    const uri = `ss://${userInfo}@${hostFmt}:${port}${q ? "?" + q : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type: "ss",
      name,
      uri,
      server,
      port,
      method,
      password,
      plugin,
    };
  }

  if (rawType === "trojan") {
    const password = opts["password"] || "";
    if (!password) return null;
    const qs = new URLSearchParams();
    if (sni) qs.set("sni", sni);
    if (allowInsecure) qs.set("allowInsecure", "1");
    const isWs = truthy(opts["ws"]);
    if (isWs) {
      qs.set("type", "ws");
      if (opts["ws-path"]) qs.set("path", opts["ws-path"]);
      if (opts["ws-headers"]) {
        const hm = /host\s*:\s*([^|]+)/i.exec(opts["ws-headers"]);
        if (hm) qs.set("host", hm[1].trim());
      }
    }
    const q = qs.toString();
    const uri = `trojan://${encodeURIComponent(password)}@${hostFmt}:${port}${q ? "?" + q : ""}#${encodeURIComponent(name)}`;
    let wsHost: string | undefined;
    if (isWs && opts["ws-headers"]) {
      const hm = /host\s*:\s*([^|]+)/i.exec(opts["ws-headers"]);
      if (hm) wsHost = hm[1].trim();
    }
    return {
      id: hashStr(uri),
      type: "trojan",
      name,
      uri,
      server,
      port,
      password,
      tls: true,
      sni,
      allowInsecure,
      network: isWs ? "ws" : undefined,
      wsPath: isWs ? opts["ws-path"] || "/" : undefined,
      wsHost,
    };
  }

  if (rawType === "vmess") {
    const uuid = opts["username"] || opts["uuid"] || "";
    if (!uuid) return null;
    const tls = truthy(opts["tls"]);
    const isWs = truthy(opts["ws"]);
    let wsHost = "";
    if (isWs && opts["ws-headers"]) {
      const hm = /host\s*:\s*([^|]+)/i.exec(opts["ws-headers"]);
      if (hm) wsHost = hm[1].trim();
    }
    const obj = {
      v: "2",
      ps: name,
      add: server,
      port: String(port),
      id: uuid,
      aid: "0",
      scy: truthy(opts["vmess-aead"]) ? "auto" : opts["encrypt-method"] || "auto",
      net: isWs ? "ws" : "tcp",
      host: wsHost,
      path: isWs ? opts["ws-path"] || "/" : "",
      tls: tls ? "tls" : "",
      sni: sni || "",
    };
    const uri = `vmess://${b64encodeAscii(JSON.stringify(obj))}`;
    return {
      id: hashStr(uri),
      type: "vmess",
      name,
      uri,
      server,
      port,
      uuid,
      alterId: 0,
      security: obj.scy,
      network: obj.net,
      wsPath: isWs ? opts["ws-path"] || "/" : undefined,
      wsHost: wsHost || undefined,
      tls,
      sni,
      allowInsecure,
    };
  }

  if (rawType === "hysteria2") {
    const password = opts["password"] || "";
    if (!password) return null;
    const qs = new URLSearchParams();
    if (sni) qs.set("sni", sni);
    if (allowInsecure) qs.set("insecure", "1");
    if (opts["download-bandwidth"]) qs.set("downmbps", opts["download-bandwidth"]);
    if (opts["port-hopping"]) qs.set("mport", opts["port-hopping"]);
    if (opts["port-hopping-interval"]) qs.set("hop-interval", opts["port-hopping-interval"]);
    const q = qs.toString();
    const uri = `hysteria2://${encodeURIComponent(password)}@${hostFmt}:${port}${q ? "?" + q : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type: "hysteria2",
      name,
      uri,
      server,
      port,
      password,
      tls: true,
      sni,
      allowInsecure,
      down: opts["download-bandwidth"] ? `${opts["download-bandwidth"]} Mbps` : undefined,
      ports: opts["port-hopping"] || undefined,
      hopInterval: opts["port-hopping-interval"] || undefined,
    };
  }

  if (rawType === "tuic" || rawType === "tuic-v5") {
    const uuid = opts["uuid"] || "";
    const password = opts["password"] || "";
    if (!uuid && !password) return null;
    const qs = new URLSearchParams();
    if (sni) qs.set("sni", sni);
    if (allowInsecure) qs.set("allow_insecure", "1");
    if (opts["alpn"]) qs.set("alpn", opts["alpn"]);
    if (opts["congestion-controller"]) qs.set("congestion_control", opts["congestion-controller"]);
    if (opts["udp-relay-mode"]) qs.set("udp_relay_mode", opts["udp-relay-mode"]);
    const user = password ? `${encodeURIComponent(uuid)}:${encodeURIComponent(password)}` : encodeURIComponent(uuid);
    const q = qs.toString();
    const uri = `tuic://${user}@${hostFmt}:${port}${q ? "?" + q : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type: "tuic",
      name,
      uri,
      server,
      port,
      uuid: uuid || undefined,
      password: password || undefined,
      tls: true,
      sni,
      allowInsecure,
      alpn: opts["alpn"] ? opts["alpn"].split(/[,;]/).map((x) => x.trim()).filter(Boolean) : undefined,
      congestionControl: opts["congestion-controller"] || undefined,
      udpRelayMode: opts["udp-relay-mode"] || undefined,
    };
  }

  return null;
}

/** 解析 Surge 配置文本（支持 `[Proxy]` 段落或直接行文本）。 */
export function parseSurgeConfig(content: string): { nodes: ProxyNode[]; errors: string[] } {
  const nodes: ProxyNode[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const lines = content.split(/\r?\n/);

  let hasSections = false;
  let inProxySection = false;
  for (const line of lines) {
    if (/^\[[A-Za-z0-9 _-]+\]$/.test(line.trim())) {
      hasSections = true;
      break;
    }
  }

  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith("#") || t.startsWith(";") || t.startsWith("//")) continue;
    if (/^\[[A-Za-z0-9 _-]+\]$/.test(t)) {
      inProxySection = /^\[Proxy\]$/i.test(t);
      continue;
    }
    if (hasSections && !inProxySection) continue;
    if (!SURGE_PROXY_LINE_RE.test(t)) continue;
    try {
      const node = parseSurgeLine(t);
      if (node && !seen.has(node.uri)) {
        seen.add(node.uri);
        nodes.push(node);
      }
    } catch (e) {
      errors.push(`${t.slice(0, 48)}… ${(e as Error).message}`);
    }
  }

  return { nodes, errors };
}
