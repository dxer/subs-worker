import type { ProxyNode } from "./types";

function hashStr(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(16).padStart(8, "0");
}

function fmtHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function b64encodeUtf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(bin);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : v === undefined || v === null ? "" : String(v).trim();
}

function toPort(v: unknown): number {
  const n = typeof v === "number" ? v : parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) && n > 0 && n <= 65535 ? n : 0;
}

export function looksLikeSingboxJson(text: string): boolean {
  const t = text.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return false;
  return t.includes('"outbounds"') || t.includes('"server_port"');
}

const SKIP_TYPES = new Set(["direct", "block", "dns", "selector", "urltest"]);

function convertOutbound(raw: Record<string, unknown>): ProxyNode | null {
  const rawType = str(raw.type).toLowerCase();
  if (!rawType || SKIP_TYPES.has(rawType)) return null;

  const server = str(raw.server).replace(/^\[|\]$/g, "");
  let port = toPort(raw.server_port);
  let ports: string | undefined;
  if (Array.isArray(raw.server_ports) && raw.server_ports.length > 0) {
    ports = raw.server_ports
      .map((x) => str(x).replace(/:/g, "-"))
      .filter(Boolean)
      .join(",");
    if (!port) {
      const m = /^(\d+)/.exec(ports);
      if (m) port = parseInt(m[1], 10);
    }
  }
  if (!server || !port) return null;

  const name = str(raw.tag) || `${server}:${port}`;
  const hostFmt = fmtHost(server);

  const tlsObj = isRecord(raw.tls) ? raw.tls : undefined;
  const tlsEnabled = tlsObj ? tlsObj.enabled === true : false;
  const sni = tlsObj ? str(tlsObj.server_name) || undefined : undefined;
  const allowInsecure = tlsObj ? tlsObj.insecure === true || undefined : undefined;
  const alpn =
    tlsObj && Array.isArray(tlsObj.alpn)
      ? tlsObj.alpn.map((x) => str(x)).filter(Boolean)
      : undefined;
  const disableSni = tlsObj && tlsObj.disable_sni === true ? true : undefined;
  const utlsObj = tlsObj && isRecord(tlsObj.utls) ? tlsObj.utls : undefined;
  const fingerprint = utlsObj ? str(utlsObj.fingerprint) || undefined : undefined;
  const realityObj = tlsObj && isRecord(tlsObj.reality) ? tlsObj.reality : undefined;
  const realityPublicKey = realityObj ? str(realityObj.public_key) || undefined : undefined;
  const realityShortId = realityObj ? str(realityObj.short_id) || undefined : undefined;

  const transport = isRecord(raw.transport) ? raw.transport : undefined;
  const tType = transport ? str(transport.type).toLowerCase() : "";
  const network = tType || undefined;
  let wsPath: string | undefined;
  let wsHost: string | undefined;
  let wsMaxEarlyData: number | undefined;
  let wsEarlyDataHeaderName: string | undefined;
  let grpcServiceName: string | undefined;
  let httpPath: string | undefined;
  let httpHost: string | undefined;

  if (transport) {
    if (tType === "ws" || tType === "httpupgrade") {
      wsPath = str(transport.path) || "/";
      if (isRecord(transport.headers) && transport.headers.Host) wsHost = str(transport.headers.Host);
      else if (transport.host) wsHost = str(transport.host);
      if (typeof transport.max_early_data === "number") wsMaxEarlyData = transport.max_early_data;
      if (transport.early_data_header_name) {
        wsEarlyDataHeaderName = str(transport.early_data_header_name);
      }
    } else if (tType === "grpc") {
      grpcServiceName = str(transport.service_name) || undefined;
    } else if (tType === "http" || tType === "h2") {
      httpPath = str(transport.path) || "/";
      if (Array.isArray(transport.host) && transport.host.length) httpHost = str(transport.host[0]);
      else if (transport.host) httpHost = str(transport.host);
    }
  }

  const baseTlsParams = (qs: URLSearchParams) => {
    if (realityPublicKey) {
      qs.set("security", "reality");
      qs.set("pbk", realityPublicKey);
      if (realityShortId) qs.set("sid", realityShortId);
    } else if (tlsEnabled) {
      qs.set("security", "tls");
    }
    if (sni) qs.set("sni", sni);
    if (fingerprint) qs.set("fp", fingerprint);
    if (alpn?.length) qs.set("alpn", alpn.join(","));
    if (allowInsecure) qs.set("allowInsecure", "1");
    if (network && network !== "tcp") {
      qs.set("type", network === "http" ? "h2" : network);
      if (network === "ws" || network === "httpupgrade") {
        if (wsPath) qs.set("path", wsPath);
        if (wsHost) qs.set("host", wsHost);
      } else if (network === "grpc" && grpcServiceName) {
        qs.set("serviceName", grpcServiceName);
      } else if (network === "http" || network === "h2") {
        if (httpPath) qs.set("path", httpPath);
        if (httpHost) qs.set("host", httpHost);
      }
    }
  };

  if (rawType === "vless") {
    const uuid = str(raw.uuid);
    if (!uuid) return null;
    const flow = str(raw.flow) || undefined;
    const qs = new URLSearchParams();
    qs.set("encryption", "none");
    if (flow) qs.set("flow", flow);
    baseTlsParams(qs);
    const uri = `vless://${encodeURIComponent(uuid)}@${hostFmt}:${port}?${qs.toString()}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type: "vless",
      name,
      uri,
      server,
      port,
      uuid,
      flow,
      network,
      wsPath,
      wsHost,
      wsMaxEarlyData,
      wsEarlyDataHeaderName,
      grpcServiceName,
      httpPath,
      httpHost,
      tls: tlsEnabled || Boolean(realityPublicKey),
      sni,
      alpn,
      fingerprint,
      allowInsecure,
      realityPublicKey,
      realityShortId,
    };
  }

  if (rawType === "vmess") {
    const uuid = str(raw.uuid);
    if (!uuid) return null;
    const alterId = typeof raw.alter_id === "number" ? raw.alter_id : 0;
    const security = str(raw.security) || "auto";
    const net = network === "http" ? "h2" : network || "tcp";
    const obj = {
      v: "2",
      ps: name,
      add: server,
      port: String(port),
      id: uuid,
      aid: String(alterId),
      scy: security,
      net,
      host: wsHost || httpHost || "",
      path: wsPath || httpPath || grpcServiceName || "",
      tls: tlsEnabled ? "tls" : "",
      sni: sni || "",
      alpn: alpn?.join(",") || "",
      fp: fingerprint || "",
    };
    const uri = `vmess://${b64encodeUtf8(JSON.stringify(obj))}`;
    return {
      id: hashStr(uri),
      type: "vmess",
      name,
      uri,
      server,
      port,
      uuid,
      alterId,
      security,
      network: net,
      wsPath,
      wsHost,
      wsMaxEarlyData,
      wsEarlyDataHeaderName,
      grpcServiceName,
      httpPath,
      httpHost,
      tls: tlsEnabled,
      sni,
      alpn,
      fingerprint,
      allowInsecure,
    };
  }

  if (rawType === "trojan") {
    const password = str(raw.password);
    if (!password) return null;
    const qs = new URLSearchParams();
    baseTlsParams(qs);
    const q = qs.toString();
    const uri = `trojan://${encodeURIComponent(password)}@${hostFmt}:${port}${q ? "?" + q : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type: "trojan",
      name,
      uri,
      server,
      port,
      password,
      network,
      wsPath,
      wsHost,
      grpcServiceName,
      httpPath,
      httpHost,
      tls: tlsEnabled || true,
      sni,
      alpn,
      fingerprint,
      allowInsecure,
    };
  }

  if (rawType === "shadowsocks" || rawType === "ss") {
    const method = str(raw.method);
    const password = str(raw.password);
    if (!method || !password) return null;
    const userInfo = b64encodeUtf8(`${method}:${password}`).replace(/=+$/g, "");
    const pluginName = str(raw.plugin);
    const pluginOpts = str(raw.plugin_opts);
    const plugin = pluginName ? (pluginOpts ? `${pluginName};${pluginOpts}` : pluginName) : undefined;
    const qs = new URLSearchParams();
    if (plugin) qs.set("plugin", plugin);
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

  if (rawType === "hysteria2" || rawType === "hy2") {
    const password = str(raw.password);
    if (!password) return null;
    const obfsObj = isRecord(raw.obfs) ? raw.obfs : undefined;
    const obfs = obfsObj ? str(obfsObj.type) || undefined : undefined;
    const obfsPassword = obfsObj ? str(obfsObj.password) || undefined : undefined;
    const up = typeof raw.up_mbps === "number" ? `${raw.up_mbps} Mbps` : undefined;
    const down = typeof raw.down_mbps === "number" ? `${raw.down_mbps} Mbps` : undefined;
    const hopInterval = str(raw.hop_interval) || undefined;
    const qs = new URLSearchParams();
    if (sni) qs.set("sni", sni);
    if (allowInsecure) qs.set("insecure", "1");
    if (obfs) qs.set("obfs", obfs);
    if (obfsPassword) qs.set("obfs-password", obfsPassword);
    if (ports) qs.set("mport", ports);
    if (hopInterval) qs.set("hop-interval", hopInterval);
    if (raw.up_mbps) qs.set("upmbps", String(raw.up_mbps));
    if (raw.down_mbps) qs.set("downmbps", String(raw.down_mbps));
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
      alpn,
      obfs,
      obfsPassword,
      up,
      down,
      ports,
      hopInterval,
    };
  }

  if (rawType === "tuic") {
    const uuid = str(raw.uuid);
    const password = str(raw.password);
    if (!uuid && !password) return null;
    const congestionControl = str(raw.congestion_control) || undefined;
    const udpRelayMode = str(raw.udp_relay_mode) || undefined;
    const reduceRtt = raw.zero_rtt_handshake === true ? true : undefined;
    const qs = new URLSearchParams();
    if (sni) qs.set("sni", sni);
    if (alpn?.length) qs.set("alpn", alpn.join(","));
    if (allowInsecure) qs.set("allow_insecure", "1");
    if (congestionControl) qs.set("congestion_control", congestionControl);
    if (udpRelayMode) qs.set("udp_relay_mode", udpRelayMode);
    if (disableSni) qs.set("disable_sni", "1");
    if (reduceRtt) qs.set("reduce_rtt", "1");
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
      alpn,
      allowInsecure,
      disableSni,
      congestionControl,
      udpRelayMode,
      reduceRtt,
    };
  }

  if (rawType === "anytls") {
    const password = str(raw.password);
    if (!password) return null;
    const qs = new URLSearchParams();
    if (sni) qs.set("sni", sni);
    if (allowInsecure) qs.set("insecure", "1");
    if (alpn?.length) qs.set("alpn", alpn.join(","));
    if (fingerprint) qs.set("fp", fingerprint);
    const q = qs.toString();
    const uri = `anytls://${encodeURIComponent(password)}@${hostFmt}:${port}${q ? "?" + q : ""}#${encodeURIComponent(name)}`;
    return {
      id: hashStr(uri),
      type: "anytls",
      name,
      uri,
      server,
      port,
      password,
      tls: true,
      sni,
      alpn,
      fingerprint,
      allowInsecure,
    };
  }

  if (rawType === "snell") {
    const psk = str(raw.psk);
    if (!psk) return null;
    const snellVersion = typeof raw.version === "number" ? raw.version : undefined;
    const reuse = typeof raw.reuse === "boolean" ? raw.reuse : undefined;
    const snellObfsMode = str(raw.obfs_mode) || undefined;
    const snellObfsHost = str(raw.obfs_host) || undefined;
    const snellMode = str(raw.mode) || undefined;
    const qs = new URLSearchParams();
    if (snellVersion) qs.set("version", String(snellVersion));
    if (reuse !== undefined) qs.set("reuse", reuse ? "1" : "0");
    if (snellObfsMode) qs.set("obfs", snellObfsMode);
    if (snellObfsHost) qs.set("obfs-host", snellObfsHost);
    if (snellMode) qs.set("mode", snellMode);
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
      snellVersion,
      reuse,
      snellObfsMode,
      snellObfsHost,
      snellMode,
    };
  }

  return null;
}

/** 解析 sing-box JSON 配置或 outbounds 数组。 */
export function parseSingboxJson(content: string): { nodes: ProxyNode[]; errors: string[] } {
  const nodes: ProxyNode[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (e) {
    return { nodes, errors: [`sing-box JSON 解析失败：${(e as Error).message}`] };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.outbounds)
      ? parsed.outbounds
      : [];

  for (const item of list) {
    if (!isRecord(item)) continue;
    try {
      const node = convertOutbound(item);
      if (node && !seen.has(node.uri)) {
        seen.add(node.uri);
        nodes.push(node);
      }
    } catch (e) {
      errors.push(`${str(item.tag || item.type)} ${(e as Error).message}`);
    }
  }
  return { nodes, errors };
}
