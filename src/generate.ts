import type { ProxyNode } from "./types";
import { b64encode } from "./parse";

/* ----------------------------- 极简 YAML 输出 ----------------------------- */

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function scalar(v: unknown): string {
  if (v === null || v === undefined) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return String(v);
  // JSON 双引号字符串同时也是合法的 YAML 双引号标量
  return JSON.stringify(String(v));
}

function keyStr(k: string): string {
  return /^[A-Za-z0-9_-]+$/.test(k) ? k : JSON.stringify(k);
}

function emit(value: unknown, indent: number): string {
  const pad = "  ".repeat(indent);

  if (Array.isArray(value)) {
    if (value.length === 0) return `${pad}[]\n`;
    let out = "";
    for (const item of value) {
      if (Array.isArray(item) || isPlainObject(item)) {
        out += `${pad}-\n${emit(item, indent + 1)}`;
      } else {
        out += `${pad}- ${scalar(item)}\n`;
      }
    }
    return out;
  }

  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (keys.length === 0) return `${pad}{}\n`;
    let out = "";
    for (const k of keys) {
      const v = value[k];
      if (Array.isArray(v) || isPlainObject(v)) {
        const empty = Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0;
        if (empty) {
          out += `${pad}${keyStr(k)}: ${Array.isArray(v) ? "[]" : "{}"}\n`;
        } else {
          out += `${pad}${keyStr(k)}:\n${emit(v, indent + 1)}`;
        }
      } else {
        out += `${pad}${keyStr(k)}: ${scalar(v)}\n`;
      }
    }
    return out;
  }

  return `${pad}${scalar(value)}\n`;
}

export function dumpYaml(obj: unknown): string {
  return emit(obj, 0);
}

/* ----------------------------- 公共 ----------------------------- */

export function uniqueNames(nodes: ProxyNode[]): string[] {
  const used = new Map<string, number>();
  return nodes.map((n, i) => {
    const base = (n.name && n.name.trim()) || `${n.type}-${i + 1}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

function parseSsPlugin(raw: string): {
  clashPlugin?: string;
  clashOpts?: Record<string, unknown>;
  sbPlugin?: string;
  sbOpts?: string;
} {
  const parts = raw.split(";").map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return {};
  const name = parts[0];
  const kv: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const i = p.indexOf("=");
    if (i >= 0) kv[p.slice(0, i)] = p.slice(i + 1);
    else kv[p] = "true";
  }

  if (name.startsWith("obfs")) {
    return {
      clashPlugin: "obfs",
      clashOpts: { mode: kv["obfs"] || kv["mode"] || "http", host: kv["obfs-host"] || kv["host"] },
      sbPlugin: "obfs-local",
      sbOpts: parts.slice(1).join(";"),
    };
  }
  if (name === "v2ray-plugin") {
    return {
      clashPlugin: "v2ray-plugin",
      clashOpts: {
        mode: kv["mode"] || "websocket",
        host: kv["host"] || "",
        path: kv["path"] || "/",
        tls: kv["tls"] === "true",
      },
      sbPlugin: "v2ray-plugin",
      sbOpts: parts.slice(1).join(";"),
    };
  }
  return {};
}

/* ----------------------------- Clash ----------------------------- */

function toClashProxy(node: ProxyNode, name: string): Record<string, unknown> {
  const p: Record<string, unknown> = {
    name,
    type: node.type,
    server: node.server,
    port: node.port,
  };
  if (node.type === "vmess" || node.type === "vless" || node.type === "trojan" || node.type === "ss") {
    p.udp = true;
  }

  if (node.type === "vmess") {
    p.uuid = node.uuid ?? "";
    p.alterId = node.alterId ?? 0;
    p.cipher = node.security || "auto";
  } else if (node.type === "vless") {
    p.uuid = node.uuid ?? "";
    if (node.flow) p.flow = node.flow;
  } else if (node.type === "trojan") {
    p.password = node.password ?? "";
  } else if (node.type === "ss") {
    p.cipher = node.method ?? "";
    p.password = node.password ?? "";
    if (node.plugin) {
      const pl = parseSsPlugin(node.plugin);
      if (pl.clashPlugin) {
        p.plugin = pl.clashPlugin;
        if (pl.clashOpts) p["plugin-opts"] = pl.clashOpts;
      }
    }
  } else if (node.type === "hysteria2") {
    p.password = node.password ?? "";
    if (node.obfs) {
      p.obfs = node.obfs;
      if (node.obfsPassword) p["obfs-password"] = node.obfsPassword;
    }
    if (node.up) p.up = node.up;
    if (node.down) p.down = node.down;
    if (node.certPin) p.fingerprint = node.certPin;
  } else if (node.type === "tuic") {
    p.uuid = node.uuid ?? "";
    p.password = node.password ?? "";
    p["congestion-controller"] = node.congestionControl || "cubic";
    p["udp-relay-mode"] = node.udpRelayMode || "native";
    if (node.reduceRtt) p["reduce-rtt"] = true;
    if (node.disableSni) p["disable-sni"] = true;
  } else if (node.type === "anytls") {
    p.password = node.password ?? "";
  }

  // TLS：vmess/vless 用 servername + 显式 tls；其余协议（trojan/hysteria2/tuic/anytls）用 sni，TLS 隐含
  if (node.tls) {
    const sni = node.sni || node.wsHost || node.server;
    if (node.type === "vmess" || node.type === "vless") {
      p.tls = true;
      p.servername = sni;
      if (node.alpn?.length) p.alpn = node.alpn;
      if (node.fingerprint) p["client-fingerprint"] = node.fingerprint;
      if (node.realityPublicKey) {
        p["reality-opts"] = {
          "public-key": node.realityPublicKey,
          ...(node.realityShortId ? { "short-id": node.realityShortId } : {}),
        };
        if (!p["client-fingerprint"]) p["client-fingerprint"] = "chrome";
      }
    } else {
      if (sni) p.sni = sni;
      if (node.alpn?.length) p.alpn = node.alpn;
      if (node.fingerprint) p["client-fingerprint"] = node.fingerprint;
    }
    if (node.allowInsecure) p["skip-cert-verify"] = true;
  }

  // 传输层
  const net = node.network || "tcp";
  if (node.type !== "ss") {
    if (net === "ws") {
      p.network = "ws";
      const ws: Record<string, unknown> = { path: node.wsPath || "/" };
      if (node.wsHost) ws.headers = { Host: node.wsHost };
      p["ws-opts"] = ws;
    } else if (net === "grpc") {
      p.network = "grpc";
      p["grpc-opts"] = { "grpc-service-name": node.grpcServiceName || "" };
    } else if (net === "h2" || net === "http") {
      p.network = "h2";
      p["h2-opts"] = {
        host: node.httpHost ? [node.httpHost] : [],
        path: node.httpPath || "/",
      };
    }
  }

  return p;
}

export function buildClashProxies(nodes: ProxyNode[]): { names: string[]; proxies: Record<string, unknown>[] } {
  const names = uniqueNames(nodes);
  const proxies = nodes.map((n, i) => toClashProxy(n, names[i]));
  return { names, proxies };
}

export function buildClashProvider(nodes: ProxyNode[]): string {
  const { proxies } = buildClashProxies(nodes);
  return dumpYaml({ proxies });
}

export function buildClash(nodes: ProxyNode[]): string {
  const { names, proxies } = buildClashProxies(nodes);
  const config = {
    "mixed-port": 7890,
    "allow-lan": false,
    mode: "rule",
    "log-level": "info",
    proxies,
    "proxy-groups": [
      {
        name: "PROXY",
        type: "select",
        proxies: [...names, "DIRECT"],
      },
    ],
    rules: ["MATCH,PROXY"],
  };
  return dumpYaml(config);
}

/* ----------------------------- sing-box ----------------------------- */

function toSingboxOutbound(node: ProxyNode, tag: string): Record<string, unknown> {
  const type = node.type === "ss" ? "shadowsocks" : node.type;
  const out: Record<string, unknown> = {
    type,
    tag,
    server: node.server,
    server_port: node.port,
  };

  if (node.type === "vmess") {
    out.uuid = node.uuid ?? "";
    out.security = node.security || "auto";
    out.alter_id = node.alterId ?? 0;
  } else if (node.type === "vless") {
    out.uuid = node.uuid ?? "";
    if (node.flow) out.flow = node.flow;
  } else if (node.type === "trojan") {
    out.password = node.password ?? "";
  } else if (node.type === "ss") {
    out.method = node.method ?? "";
    out.password = node.password ?? "";
    if (node.plugin) {
      const pl = parseSsPlugin(node.plugin);
      if (pl.sbPlugin) {
        out.plugin = pl.sbPlugin;
        if (pl.sbOpts) out.plugin_opts = pl.sbOpts;
      }
    }
  } else if (node.type === "hysteria2") {
    out.password = node.password ?? "";
    if (node.obfs) {
      out.obfs = { type: "salamander", password: node.obfsPassword || "" };
    }
    if (node.up) {
      const mbps = parseInt(node.up, 10);
      if (mbps) out.up_mbps = mbps;
    }
    if (node.down) {
      const mbps = parseInt(node.down, 10);
      if (mbps) out.down_mbps = mbps;
    }
  } else if (node.type === "tuic") {
    out.uuid = node.uuid ?? "";
    out.password = node.password ?? "";
    out.congestion_control = node.congestionControl || "cubic";
    out.udp_relay_mode = node.udpRelayMode || "native";
  } else if (node.type === "anytls") {
    out.password = node.password ?? "";
  }

  // TLS
  const needTls =
    Boolean(node.tls) ||
    node.type === "trojan" ||
    node.type === "hysteria2" ||
    node.type === "tuic" ||
    node.type === "anytls";
  if (needTls) {
    const tls: Record<string, unknown> = { enabled: true };
    const sni = node.sni || node.wsHost || node.server;
    if (sni) tls.server_name = sni;
    if (node.allowInsecure) tls.insecure = true;
    if (node.alpn?.length) tls.alpn = node.alpn;
    if (node.certPin) tls.certificate_public_key_sha256 = [node.certPin];
    if (node.fingerprint) tls.utls = { enabled: true, fingerprint: node.fingerprint };
    if (node.realityPublicKey) {
      tls.reality = {
        enabled: true,
        public_key: node.realityPublicKey,
        ...(node.realityShortId ? { short_id: node.realityShortId } : {}),
      };
      if (!tls.utls) tls.utls = { enabled: true, fingerprint: node.fingerprint || "chrome" };
    }
    out.tls = tls;
  }

  // 传输层
  const net = node.network || "tcp";
  if (node.type !== "ss") {
    if (net === "ws") {
      const tr: Record<string, unknown> = { type: "ws" };
      if (node.wsPath) tr.path = node.wsPath;
      if (node.wsHost) tr.headers = { Host: node.wsHost };
      out.transport = tr;
    } else if (net === "grpc") {
      out.transport = { type: "grpc", service_name: node.grpcServiceName || "" };
    } else if (net === "h2" || net === "http") {
      const tr: Record<string, unknown> = { type: "http" };
      if (node.httpHost) tr.host = [node.httpHost];
      if (node.httpPath) tr.path = node.httpPath;
      out.transport = tr;
    }
  }

  return out;
}

export function buildSingbox(nodes: ProxyNode[]): string {
  const names = uniqueNames(nodes);
  const outbounds = nodes.map((n, i) => toSingboxOutbound(n, names[i]));
  outbounds.push({ type: "selector", tag: "proxy", outbounds: [...names, "direct"], default: names[0] });
  outbounds.push({ type: "direct", tag: "direct" });

  const config = {
    log: { level: "info" },
    inbounds: [
      { type: "mixed", tag: "mixed-in", listen: "127.0.0.1", listen_port: 2080 },
    ],
    outbounds,
    route: { rules: [], final: "proxy" },
  };
  return JSON.stringify(config, null, 2);
}

/* ----------------------------- base64 ----------------------------- */

export function buildBase64(nodes: ProxyNode[]): string {
  return b64encode(nodes.map((n) => n.uri).join("\n"));
}
